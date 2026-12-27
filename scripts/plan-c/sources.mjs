/** Candidate discovery only. This is not proof that a path runs or is safe. */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { posix } from "node:path";
import { pathToFileURL } from "node:url";
import ts from "typescript";
import { programFor, relations } from "./relations.mjs";

const hash = text => createHash("sha256").update(text).digest("hex");
const git = (...args) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 8 << 20 }).trim();
const actions = new Set(["insert", "update", "upsert", "delete", "rpc", "from", "upload", "remove", "invoke",
  "sendBeacon", "setItem", "removeItem", "put", "add", "clear", "execute", "fetch", "mutate"]);
const dispatch = /^(?:action|op|method|resource|kind|pathname|route|operation|cmd)$/i;
const facts = /status|accepted|completed?|eligible|blocked|require|author|owner|master|role|publish|revision|version|progress|visibility|prerequisite|grant|withdraw|permission|evidence|access|denominator|passed|isActive|can[A-Z]|ready|nextAction|digest|review|receip|submitted/;
const literal = node => node && ts.isStringLiteralLike(node) ? node.text : null;
function callee(expression) {
  if (ts.isIdentifier(expression)) return expression.text;
  if (ts.isPropertyAccessExpression(expression)) return expression.name.text;
  if (ts.isElementAccessExpression(expression)) return literal(expression.argumentExpression);
  return null;
}

function target(file, specifier, files) {
  if (!specifier) return null;
  if (!(specifier.startsWith(".") || specifier.startsWith("@/"))) return "external";
  const path = specifier.startsWith("@/") ? "src/" + specifier.slice(2) : posix.join(posix.dirname(file), specifier);
  const stem = path.replace(/\.jsx?$/, "");
  return [path, stem+".ts",stem+".tsx",stem+"/index.ts",stem+"/index.tsx",stem+".js",stem+".mjs"]
    .find(name=>files.has(name)) ?? null;
}

export function inspect(file, text, files) {
  const source = ts.createSourceFile(file,text,ts.ScriptTarget.Latest,true);
  if (source.parseDiagnostics.length) throw new Error("Cannot inventory " + file);
  const rows = [];
  // Bind a single compilation unit. Import edges (including re-exports) are
  // inventoried separately. Do not treat a property and a local as one name.
  const options={noResolve:true,noLib:true,allowJs:true,target:ts.ScriptTarget.Latest};
  const host=ts.createCompilerHost(options);
  host.getSourceFile=()=>source;
  const checker=ts.createProgram([file],options,host).getTypeChecker();
  function resolve(node,seen=new Set()) {
    if (!ts.isIdentifier(node)) return callee(node);
    if (ts.isPropertyAccessExpression(node.parent) && node.parent.name===node) return node.text;
    const sym=checker.getSymbolAtLocation(node);
    if (!sym || seen.has(sym)) return node.text;
    seen.add(sym);
    const item=sym.declarations?.[0];
    if (item && (ts.isImportSpecifier(item) || ts.isBindingElement(item)))
      return item.propertyName?.text ?? node.text;
    if (item && ts.isVariableDeclaration(item) && item.initializer) {
      let rhs=item.initializer;
      while (ts.isParenthesizedExpression(rhs) || ts.isAsExpression(rhs) || ts.isNonNullExpression(rhs))
        rhs=rhs.expression;
      return resolve(rhs,seen)??node.text;
    }
    return node.text;
  }
  function targets(node) {
    const options = new Set();
    // Follow only immutable bindings in this source. A provisional false
    // keeps cycles unresolved while allowing either arm to add known names.
    const bindings = new Map();
    function visitOption(value) {
      if (!value) return false;
      if (ts.isStringLiteralLike(value)) { options.add(value.text); return true; }
      if (ts.isParenthesizedExpression(value) || ts.isAsExpression(value)) return visitOption(value.expression);
      if (ts.isIdentifier(value)) {
        const symbol=checker.getSymbolAtLocation(value);
        if (symbol?.declarations?.length!==1) return false;
        const item=symbol.declarations[0];
        if (!ts.isVariableDeclaration(item) || item.getSourceFile()!==source ||
            !ts.isIdentifier(item.name) || !ts.isVariableDeclarationList(item.parent) ||
            !(item.parent.flags & ts.NodeFlags.Const)) return false;
        if (bindings.has(symbol)) return bindings.get(symbol);
        bindings.set(symbol,false);
        const complete=visitOption(item.initializer);
        bindings.set(symbol,complete);
        return complete;
      }
      if (!ts.isConditionalExpression(value)) return false;
      const yes=visitOption(value.whenTrue);
      const no=visitOption(value.whenFalse);
      return yes && no;
    }
    const unresolved=!visitOption(node);
    const alternatives=[...options].sort();
    return {value:!unresolved && alternatives.length===1?alternatives[0]:null,alternatives,unresolved};
  }
  // Identify wrappers forwarding a parameter to a database operation. A
  // computed name stays unresolved unless all its choices can be enumerated.
  function targetIndex(expr,op) {
    if (!ts.isIdentifier(expr)) return 0;
    const fn=checker.getSymbolAtLocation(expr)?.declarations?.[0];
    if (!fn || !ts.isFunctionDeclaration(fn) || !fn.body) return 0;
    const indexes=new Set();
    function inspectInner(node) {
      if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)
        && callee(node.expression)===op && node.arguments.length) {
        const arg=checker.getSymbolAtLocation(node.arguments[0]);
        indexes.add(arg ? fn.parameters.findIndex(p=>checker.getSymbolAtLocation(p.name)===arg) : -1);
      }
      ts.forEachChild(node,inspectInner);
    }
    inspectInner(fn.body);
    return indexes.size===1?[...indexes][0]:-1;
  }
  const location = node => source.getLineAndCharacterOfPosition(node.getStart(source)).line+1;
  function visit(node, owner) {
    if (ts.isFunctionLike(node)) owner = node.name?.getText(source) ?? node.parent?.name?.getText(source) ?? owner;
    const add = (group, kind, value, detail={}) => rows.push({file,line:location(node),owner,group,kind,value,
      fingerprint:hash(node.getText(source)),...detail});
    function link(kind, spec) {
      const value=literal(spec);
      add("links",kind,value,{target:target(file,value,files)});
    }
    if (ts.isImportDeclaration(node)) link("import",node.moduleSpecifier);
    if (ts.isExportDeclaration(node) && node.moduleSpecifier) link("reexport",node.moduleSpecifier);
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const tag=node.tagName.getText(source);
      for (const prop of node.attributes.properties) if (ts.isJsxAttribute(prop)) {
        const key=prop.name.getText(source);
        if (key==="path" || key==="to" || key==="href")
          add("entries",key,literal(prop.initializer),{tag});
        if (/^on(?:Click|Submit|Select|Confirm|Save|Start|Change)$/.test(key))
          add("entries","handler",key,{tag});
      }
    }
    if (ts.isCallExpression(node)) {
      const name=resolve(node.expression);
      const first=node.arguments[0];
      if (node.expression.kind===ts.SyntaxKind.ImportKeyword || name==="require") link("dynamic",first);
      if (actions.has(name)) {
        const receiver=ts.isPropertyAccessExpression(node.expression)?callee(node.expression.expression):null;
        const access=["from","rpc","invoke","fetch"].includes(name)
          ? targets(node.arguments[targetIndex(node.expression,name)]) : {value:null};
        add("access",name,access.value,{...access,receiver});
      }
      if (name && /(?:Request|Navigate|navigate|redirect|createTool|^tool$|^fetch$|^request$|enqueue|registerTool)/.test(name))
        add("entries",name,literal(first));
    }
    if (ts.isIfStatement(node) || ts.isConditionalExpression(node) || ts.isCaseClause(node) ||
        (ts.isCallExpression(node) && ["every","some","find","filter"].includes(callee(node.expression))) ||
        (ts.isReturnStatement(node) && node.expression) ||
        (ts.isPrefixUnaryExpression(node) && node.operator===ts.SyntaxKind.ExclamationToken) ||
        (ts.isBinaryExpression(node) && [ts.SyntaxKind.EqualsEqualsEqualsToken,ts.SyntaxKind.ExclamationEqualsEqualsToken,
          ts.SyntaxKind.EqualsEqualsToken,ts.SyntaxKind.ExclamationEqualsToken,ts.SyntaxKind.QuestionQuestionToken,
          ts.SyntaxKind.GreaterThanToken,ts.SyntaxKind.LessThanToken,
          ts.SyntaxKind.AmpersandAmpersandToken,ts.SyntaxKind.BarBarToken,
          ts.SyntaxKind.GreaterThanEqualsToken,ts.SyntaxKind.LessThanEqualsToken].includes(node.operatorToken.kind))) {
      const test=ts.isIfStatement(node)?node.expression:ts.isConditionalExpression(node)?node.condition:node;
      const fields=new Set();
      function collect(n) {
        if (ts.isIdentifier(n) || ts.isStringLiteralLike(n)) {
          for (const field of [n.text,ts.isIdentifier(n)?resolve(n):null])
            if (field && /^[a-zA-Z_$][\w$]{0,79}$/.test(field) && facts.test(field)) fields.add(field);
        }
        ts.forEachChild(n,collect);
      }
      if (ts.isCaseClause(test)) {
        add("entries","case",literal(test.expression));
      } else {
        collect(test);
        if (fields.size) add("decisions",ts.SyntaxKind[test.kind],[...fields].sort(),{expression:hash(test.getText(source))});
        if (ts.isBinaryExpression(node) && dispatch.test(resolve(node.left))) add("entries","dispatch",literal(node.right));
      }
    }
    ts.forEachChild(node,child=>visit(child,owner));
  }
  visit(source,"module");
  return rows;
}

export function inventory() {
  const all=git("ls-files","-z").split("\0").filter(Boolean);
  const files=new Set(all);
  const paths=all.filter(f=>/^(src|api|scripts|build|supabase\/functions)\/.*\.[cm]?[jt]sx?$/.test(f));
  const groups={links:[],entries:[],access:[],decisions:[]};
  const modules=[];
  for (const file of paths) {
    const text=readFileSync(file,"utf8");
    const usage=/\.(?:test|spec)\.|\/__tests__\/|^scripts\/plan-c\/controls\.mjs$/.test(file)?"test":file.startsWith("scripts/")?"tool":"unreviewed";
    modules.push({file,usage,sha256:hash(text)});
    if (usage==="test") continue;
    if (/^api\/[^/]+\.ts$/.test(file)) groups.entries.push({file,line:1,kind:"function",value:file.slice(0,-3)});
    for (const {group,...row} of inspect(file,text,files)) groups[group].push(row);
  }
  for (const row of JSON.parse(readFileSync("vercel.json","utf8")).rewrites)
    groups.entries.push({file:"vercel.json",kind:"rewrite",value:row.source,target:row.destination});
  const runtime=modules.filter(m=>m.usage==="unreviewed" && /\.tsx?$/.test(m.file)).map(m=>m.file);
  groups.relations=relations(programFor(runtime),runtime);
  return {commit:git("rev-parse","HEAD"),clean:!git("status","--porcelain"),modules,...groups};
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  process.stdout.write(JSON.stringify(inventory())+"\n");
}
