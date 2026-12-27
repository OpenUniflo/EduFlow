/** Independently inventory Supabase relation operations from resolved TS signatures.
 * Keep syntax-only candidates too. Unresolved or escaped builders need review.
 */
import { createHash } from "node:crypto";
import { resolve, relative } from "node:path";
import ts from "typescript";

const methods = new Set(["select", "insert", "update", "upsert", "delete"]);
const location = node => {
  const file = node.getSourceFile();
  return {file:relative(process.cwd(),file.fileName),line:file.getLineAndCharacterOfPosition(node.getStart()).line+1};
};

export function programFor(files, hostFactory) {
  const settings=ts.readConfigFile("tsconfig.json",ts.sys.readFile);
  if (settings.error) throw Error(settings.error.messageText);
  const {options,errors}=ts.convertCompilerOptionsFromJson(settings.config.compilerOptions,process.cwd());
  if(errors.length) throw Error(errors[0].messageText);
  return ts.createProgram(files.map(f=>resolve(f)),options,hostFactory?.(options));
}

export function relations(program, files, onRpc) {
  const checker=program.getTypeChecker();
  const calls=[], callers=new Map(), escapes=new Set(), rows=[];
  const symbol=node=>{
    const sym=checker.getSymbolAtLocation(node);
    return sym && sym.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(sym) : sym;
  };
  const unwrap=node=>{
    while(ts.isAsExpression(node)||ts.isParenthesizedExpression(node)||ts.isNonNullExpression(node)
      ||ts.isSatisfiesExpression(node)) node=node.expression;
    return node;
  };
  // Restrict closed-world inference to private functions whose references
  // are all direct calls. Passing a callback, a re-export, an optional
  // parameter or an unresolved argument leaves a separate review row.
  function visit(node) {
    if(ts.isIdentifier(node) && node.parent.name!==node &&
      !(ts.isCallExpression(node.parent) && node.parent.expression===node)){
      const ref=symbol(node)?.valueDeclaration;
      if(ref) escapes.add(ref);
    }
    if(ts.isShorthandPropertyAssignment(node)){
      const decl=checker.getShorthandAssignmentValueSymbol(node)?.valueDeclaration;
      if(decl) escapes.add(decl);
    }
    if(ts.isExportSpecifier(node)){
      const decl=checker.getExportSpecifierLocalTargetSymbol(node)?.valueDeclaration;
      if(decl) escapes.add(decl);
    }
    if(ts.isCallExpression(node)){
      const expr=unwrap(node.expression);
      const key=ts.isPropertyAccessExpression(expr)?expr.name:expr;
      if(ts.isIdentifier(key)||ts.isElementAccessExpression(key)){
        const declaration=symbol(key)?.valueDeclaration;
        if (declaration) {
          if(!callers.has(declaration)) callers.set(declaration,[]);
          callers.get(declaration).push(node);
        }
        const op=ts.isIdentifier(key)?key.text:undefined;
        if(!op || methods.has(op) || op==="from" || (onRpc && op==="rpc") || ts.isIdentifier(expr)) calls.push(node);
      }
    }
    ts.forEachChild(node,visit);
  }
  for(const file of files){
    const source=program.getSourceFile(resolve(file));
    if (!source) throw Error("Missing source "+file);
    visit(source);
  }
  function method(node){
    const declaration=checker.getResolvedSignature(node)?.declaration;
    if(!declaration || !/\/@supabase\/(?:postgrest-js|supabase-js)\//.test(declaration.getSourceFile().fileName)) return;
    // After a mutation, .select() requests returned columns. It is not a
    // second query. Only the relation builder starts a new table read.
    const name=declaration.name?.getText();
    if(name==="select" && declaration.parent.name?.getText()!=="PostgrestQueryBuilder") return;
    return name;
  }
  function options(node,seen=new Set()){
    if(!node || seen.has(node)) return [null];
    const next=new Set([...seen,node]);
    const value=unwrap(node);
    if(ts.isStringLiteralLike(value)) return [value.text];
    if(ts.isConditionalExpression(value))
      return [...options(value.whenTrue,next),...options(value.whenFalse,next)];
    if(ts.isIdentifier(value)){
      const decl=symbol(value)?.valueDeclaration;
      if(decl && ts.isVariableDeclaration(decl) && decl.initializer && decl.parent.flags & ts.NodeFlags.Const)
        return options(decl.initializer,next);
      if(decl && ts.isParameter(decl)){
        const fn=decl.parent, index=fn.parameters.indexOf(decl);
        const caller=ts.isArrowFunction(fn)||ts.isFunctionExpression(fn)?fn.parent:fn;
        const references=callers.get(caller);
        // A function can also escape to an external consumer. Keep this fact
        // distinct from the finite set found at known call sites.
        if(references?.length) {
          const isConst=ts.isVariableDeclaration(caller) && (caller.parent.flags & ts.NodeFlags.Const);
          const owner=isConst ? caller.parent.parent : caller;
          const local=(isConst || ts.isFunctionDeclaration(fn)) && !escapes.has(caller)
            && !decl.dotDotDotToken && !decl.initializer && !decl.questionToken
            && !(ts.getCombinedModifierFlags(owner) & (ts.ModifierFlags.Export|ts.ModifierFlags.Default))
            && references.every(call=>call.getSourceFile()===fn.getSourceFile()
              && !call.arguments.some(ts.isSpreadElement));
          const known=references.flatMap(call=>options(call.arguments[index],next));
          return local ? known : [...known,null];
        }
      }
    }
    const type=checker.getTypeAtLocation(value);
    return (type.isUnion()?type.types:[type]).map(t=>t.isStringLiteral()?t.value:null);
  }
  function origin(value,seen=new Set()){
    if(!value || seen.has(value)) return [];
    seen.add(value);
    const node=unwrap(value);
    if(ts.isCallExpression(node)&&method(node)==="from") return [node];
    if(ts.isConditionalExpression(node)) {
      const branches=[node.whenTrue,node.whenFalse].map(branch=>origin(branch,new Set(seen)));
      return branches.flatMap(side=>side.length?side:[null]);
    }
    if(ts.isIdentifier(node)){
      const decl=symbol(node)?.valueDeclaration;
      if(decl && ts.isVariableDeclaration(decl) && decl.parent.flags & ts.NodeFlags.Const)
        return origin(decl.initializer,seen);
      if(decl && ts.isBindingElement(decl) && ts.isVariableDeclaration(decl.parent.parent))
        return origin(decl.parent.parent.initializer,seen);
    }
    return [];
  }
  function record(node,operation,relation){
    const values=relation?options(relation.arguments[0]):[null];
    const safe=values.filter(v=>v && /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(v));
    const tables=[...new Set(safe)].sort();
    rows.push({...location(node),operation,tables,unresolved:safe.length!==values.length,
      relation:relation?location(relation):null,
      fingerprint:createHash("sha256").update(node.getText()).digest("hex")});
  }
  for(const call of calls){
    const operation=method(call);
    if(onRpc && operation==="rpc") {
      const targets=options(call.arguments[0]);
      const alternatives=[...new Set(targets.filter(name=>typeof name==="string"))].sort();
      const unresolved=targets.includes(null) || !alternatives.length;
      const fn=ts.findAncestor(call,ts.isFunctionLike);
      onRpc({...location(call),owner:fn?.name?.getText(),alternatives,unresolved,
        value:!unresolved && alternatives.length===1?alternatives[0]:null});
    } else if(operation==="from") record(call,"from",call);
    else if(methods.has(operation)){
      const expr=unwrap(call.expression);
      const receiver=ts.isPropertyAccessExpression(expr)||ts.isElementAccessExpression(expr)
        ?expr.expression:expr;
      const sources=origin(receiver);
      if(!sources.length) record(call,operation,null);
      for(const source of sources) record(call,operation,source);
    }
  }
  return rows;
}
