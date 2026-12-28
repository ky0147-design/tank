import ts from 'typescript';
import {readFileSync} from 'node:fs';
const path='src/bots/contestant.ts';
const text=readFileSync(path,'utf8');
function format(s){
 const src=ts.createSourceFile(path,s,ts.ScriptTarget.Latest,true,ts.ScriptKind.TS);
 if(src.parseDiagnostics.length) throw Error('parse failed');
 const opts={...ts.getDefaultFormatCodeSettings('\n'),indentSize:2,tabSize:2,convertTabsToSpaces:true,indentStyle:ts.IndentStyle.Smart,insertSpaceAfterOpeningAndBeforeClosingNonemptyBraces:true,insertSpaceAfterFunctionKeywordForAnonymousFunctions:false,semicolons:ts.SemicolonPreference.Ignore};
 const fc=ts.formatting.getFormatContext(opts,{getNewLine:()=>'\n'});
 const delta=ts.formatting.formatDocument(src,fc).reverse().sort((a,b)=>b.span.start-a.span.start);
 for(const item of delta)s=s.slice(0,item.span.start)+item.newText+s.slice(item.span.start+item.span.length);
 return s;
}
function emit(text){return ts.transpileModule(text,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext,removeComments:true}}).outputText;}
function tokens(s){
 const sc=ts.createScanner(ts.ScriptTarget.Latest,true,ts.LanguageVariant.Standard,s);
 const list=[];
 for(let t=sc.scan();t!==ts.SyntaxKind.EndOfFileToken;t=sc.scan()){
  const x=sc.getTokenText();
  list.push([t,t===ts.SyntaxKind.NumericLiteral?Number(x):x]);
 }
 return JSON.stringify(list);
}
function decimals(s){
 const sc=ts.createScanner(ts.ScriptTarget.Latest,true,ts.LanguageVariant.Standard,s);
 const edits=[];
 for(let t=sc.scan();t!==ts.SyntaxKind.EndOfFileToken;t=sc.scan()){
  if(t===ts.SyntaxKind.NumericLiteral&&sc.getTokenText().startsWith('.'))edits.push(sc.getTokenPos());
 }
 for(const i of edits.reverse())s=s.slice(0,i)+'0'+s.slice(i);
 return s;
}
const formatted=format(decimals(format(text))).replace(/[ 	]+$/gm,'');
if(tokens(emit(text))!==tokens(emit(formatted)))throw Error('different emitted tokens');
process.stdout.write(formatted);
