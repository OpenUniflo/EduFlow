"""Reconstruct discovery inputs. This only checks inventory integrity, not coverage."""
import argparse
import ast
from collections import Counter
import json
from pathlib import Path
import re
import subprocess

from evidence import ROOT, candidate, digest, encode, git, read, require

ROUTES = {'get','post','put','patch','delete','websocket','api_route'}
OPERATIONS = {'execute','executemany','call','callproc','json_request','Request','send_message',
              'upload','download','put_object','delete_object','upsert','insert','update','delete'}
SQL_HINT = re.compile(r'\b(insert\s+into|update|delete\s+from|merge\s+into|truncate|from|join|call|execute|'
                      r'create\s+(?:or\s+replace\s+)?(?:function|procedure|trigger|table|policy|view))'
                      r'\s+(?:only\s+)?([a-z_][\w$]*(?:\.[a-z_][\w$]*)?)?', re.I)


def service(file, text):
    def walk(node, owner):
        if isinstance(node, (ast.ClassDef, ast.FunctionDef, ast.AsyncFunctionDef)):
            owner = owner + '.' + node.name
            for decorator in node.decorator_list:
                if isinstance(decorator, ast.Call) and getattr(decorator.func,'attr',None) in ROUTES:
                    yield 'entries', row(decorator,owner,'route',literal(decorator))
        if isinstance(node,ast.Call):
            op = getattr(node.func,'attr',getattr(node.func,'id',None))
            if op in OPERATIONS:
                value = literal(node)
                if op in ('execute','executemany') and value is not None:
                    # Never emit SQL text, data, or function arguments.
                    match = re.search(r'\b(?:from|into|update|select)\s+([\w.]+)',value,re.I)
                    value = match[1] if match else None
                if value and not re.fullmatch(r'[\w./-]+',value):
                    value = None
                yield 'access', row(node,owner,op,value)
        if isinstance(node,(ast.If,ast.IfExp,ast.Compare,ast.BoolOp)):
            yield 'decisions',row(getattr(node,'test',node),owner,type(node).__name__,None)
        for child in ast.iter_child_nodes(node):
            yield from walk(child,owner)

    def literal(node):
        if node.args and isinstance(node.args[0],ast.Constant) and isinstance(node.args[0].value,str):
            return node.args[0].value

    def row(node,owner,kind,value):
        return dict(file=file,owner=owner,line=node.lineno,kind=kind,value=value,
                    fingerprint=digest(ast.dump(node).encode()))
    return walk(ast.parse(text,filename=file),'module')


def sql_hints(file,text):
    # Include old definitions and dynamic candidates. A lexical match can be in
    # a comment or string and cannot establish the effective database contract.
    for line,source in enumerate(text.splitlines(),1):
        for hit in SQL_HINT.finditer(source):
            yield dict(file=file,line=line,kind=' '.join(hit[1].lower().split()),value=hit[2],
                       fingerprint=digest(source.encode()))


def catalog(raw):
    result = []
    seen = set()
    for line in raw.splitlines():
        schema,kind,name,fingerprint = line.split('|')
        key = (schema,kind,name)
        require(all(key) and key not in seen and re.fullmatch('[0-9a-f]{64}',fingerprint),
                'missing, duplicate or malformed catalog row')
        seen.add(key)
        result.append(dict(schema=schema,kind=kind,name=name,fingerprint=fingerprint))
    require({'schema','trigger','constraint','routine','policy','table','view','sequence','index'}
            <= {x['kind'] for x in result if x['schema']=='public'}, 'incomplete catalog')
    return result


def rpc_links(access, objects):
    """Cross-check literal RPC branches. One overload match cannot verify argument types."""
    definitions = {}
    for row in objects:
        if row['kind']=='routine':
            name = (row['schema'],row['name'].split('(',1)[0])
            definitions.setdefault(name,[]).append(row['name'])
    for row in access:
        file,kind = row['file'],row['kind']
        if file.startswith('api/') and kind=='rpc':
            schema = 'public'
            choices = row['alternatives']
            unknown = row['unresolved']
        elif file.startswith('services/workflow/src/') and kind=='call':
            schema = 'workflow_private'
            choices = [row['value']] if row['value'] else []
            unknown = not choices
        elif file.startswith('services/parser/src/') and kind=='json_request':
            schema = 'public'
            choices = [row['value'].split('/')[-1]] if (row['value'] or '').startswith('/rest/v1/rpc/') else []
            unknown = not choices
        else:
            continue
        for target in choices + ([None] if unknown else []):
            yield dict(file=file,line=row['line'],owner=row['owner'],fingerprint=row['fingerprint'],
                       schema=schema,target=target,signatures=sorted(definitions.get((schema,target),[])))


def relation_links(operations, objects):
    """Check candidate names against the client-facing schema, never assume reachability."""
    relations = {row['name']:row for row in objects if row['schema']=='public'
                 and row['kind'] in ('table','view','materialized','foreign')}
    for row in operations:
        for name in row['tables'] + ([None] if row['unresolved'] else []):
            match = relations.get(name, {})
            yield dict(file=row['file'],line=row['line'],operation=row['operation'],
                       fingerprint=row['fingerprint'],target=name,kind=match.get('kind'),
                       definition=match.get('fingerprint'))


def collect(raw):
    identity = candidate()
    require(identity['clean'], 'dirty candidate')
    src = json.loads(subprocess.check_output(['node','scripts/plan-c/sources.mjs'],cwd=ROOT))
    require(src.pop('clean') and src.pop('commit')==identity['commit'],'wrong source candidate')
    src.update(sql=[],catalog=catalog(raw))
    for file in git('ls-files','-z','services','supabase/migrations','scripts').split('\0'):
        if not file:
            continue
        py = file.endswith('.py') and ('/src/' in file or file.startswith('scripts/'))
        if not py and not file.endswith('.sql'):
            continue
        content = (ROOT/file).read_bytes()
        usage = 'test' if file.split('/')[-1].startswith('test_') else (
            'tool' if file.startswith('scripts/') else 'migration' if file.endswith('.sql') else 'service')
        src['modules'].append(dict(file=file,usage=usage,sha256=digest(content)))
        if usage=='test':
            continue
        if not py:
            src['sql'].extend(sql_hints(file,content.decode()))
        else:
            for group,row in service(file,content.decode()):
                src[group].append(row)
    src['relationLinks'] = list(relation_links(src['relations'],src['catalog']))
    src['rpcLinks'] = list(rpc_links(src['access'],src['catalog']))
    require(identity==candidate(),'source changed')
    return dict(candidate=identity,groups=src)


def compare(expected,observed):
    require(expected['candidate']==observed['candidate'],'candidate mismatch')
    require(set(expected['groups'])==set(observed['groups']),'missing discovery source')
    for group,rows in expected['groups'].items():
        left = Counter(map(encode,rows))
        right = Counter(map(encode,observed['groups'][group]))
        require(left==right,f'{group}: {sum((left-right).values())} missing, {sum((right-left).values())} extra')


if __name__=='__main__':
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('action',choices=['capture','replay'])
    cli.add_argument('catalog',type=Path,help='unmodified psql -XAt output from catalog.sql')
    cli.add_argument('snapshot',type=Path)
    cli.add_argument('--catalog-sha256',required=True)
    args = cli.parse_args()
    raw = args.catalog.read_bytes()
    require(digest(raw)==args.catalog_sha256,'catalog differs from supplied digest')
    data = collect(raw.decode())
    if args.action=='capture':
        require(not args.snapshot.resolve().is_relative_to(ROOT),'keep discovery evidence outside checkout')
        with args.snapshot.open('xb') as output:
            output.write(encode(data))
    else:
        compare(data,read(args.snapshot))
    print(data['candidate']['commit'],{k:len(v) for k,v in data['groups'].items()})
