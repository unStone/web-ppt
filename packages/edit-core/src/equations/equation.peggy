{
 const run=(text,sty=/^[0-9+−=·∞→]$/u.test(text)?'p':'i')=>({kind:'run',text,sty});
 const symbols={alpha:'α',beta:'β',gamma:'γ',delta:'δ',epsilon:'ε',theta:'θ',lambda:'λ',mu:'μ',sigma:'σ',pi:'π',phi:'φ',omega:'ω',Delta:'Δ',Sigma:'Σ',Omega:'Ω',infty:'∞',cdot:'·',times:'×',div:'÷',pm:'±',le:'≤',ge:'≥',neq:'≠',to:'→',rightarrow:'→',approx:'≈',partial:'∂',nabla:'∇',in:'∈',forall:'∀',exists:'∃'};
 const scripts=(base,terms)=>{
 const result={kind:'script',base};
 for(const [name,value] of terms){
 const field=name==='_'?'sub':'sup';
 if(result[field])error('脚标重复');
 result[field]=value;
 }
 return result;
 };
 const rows=(first,tail)=>[first,...tail.map(t=>t[1])];
 const merge=(head,tail)=>[...head,...tail.flat()];
}
Start = _ result:Sequence _ !. {return result}
Sequence = first:Term rest:(_ term:Term {return term})* {return merge(first,rest)}
Term = first:Script rest:(_ "/" _ s:Script {return s})* {
 return rest.reduce((num,den)=>[{kind:'frac',type:'bar',num,den}],first);
}
Script = base:Atom terms:Scripts {return terms.length?[scripts(base,terms)]:base}
Scripts = ([\^_] Arg)*
Arg = Group / AtomSimple
Group = "{" _ body:Sequence _ "}" {return body}
      / "(" _ body:Sequence _ ")" {return body}
Atom = Fraction / Radical / Matrix / Stack / Delimiter / Nary / Accent / Limit / Group / AtomSimple
Fraction = f:("\\frac"/"\\dfrac"/"\\tfrac"/"\\binom") _ num:Group _ den:Group {return [{kind:'frac',type:f==='\\binom'?'noBar':'bar',num,den}]}
Radical = "\\sqrt" deg:("[" s:Sequence "]" {return s})? _ base:Group {return [{kind:'rad',deg:deg??[],base}]}
 / "√(" deg:Sequence "&" base:Sequence ")" {return [{kind:'rad',deg,base}]}
 / "√" base:Arg {return [{kind:'rad',deg:[],base}]}
Matrix = ("\\begin{matrix}"/"■(") first:Row rest:(RowSep Row)* ("\\end{matrix}"/")") {
 const matrix=rows(first,rest);
 if(matrix.some(r=>r.length!==first.length))error('矩阵列数不一致');
 return [{kind:'matrix',rows:matrix}];
 }
Row = first:Sequence rest:("&" Sequence)* {return rows(first,rest)}
RowSep = "\\\\" / "@"
Stack = ("\\begin{aligned}"/"█(") first:Sequence rest:(RowSep Sequence)* ("\\end{aligned}"/")") {return [{kind:'stack',rows:rows(first,rest)}]}
Delimiter = ("\\left"/"〖") beg:[(\[|] first:Sequence rest:("," Sequence)* ("\\right"/"〗") end:[)\]|] {
 if(({ '(':')','[':']','|':'|' })[beg]!==end)error('定界符不匹配');
 return [{kind:'delim',beg,end,items:rows(first,rest),sep:','}];
}
Nary = symbol:("\\sum"/"\\prod"/"\\int"/"∑"/"∏"/"∫") args:Scripts _ "▒"? _ base:Arg {
 const chr=({'\\sum':'∑','\\prod':'∏','\\int':'∫'})[symbol]??symbol;
 const {sub=[],sup=[]}=scripts([],args);
 return [{kind:'nary',chr,base,sub,sup,underOver:chr!=='∫'}];
}
Accent = name:("\\vec"/"\\hat"/"\\bar"/"\\overline"/"\\underline"/"\\tilde") base:Arg {
 const chr=({'\\vec':'⃗','\\hat':'̂','\\tilde':'̃'})[name]??'̅';
 return [{kind:'acc',base,chr,...(chr==='̅'?{below:name==='\\underline'}:{})}];
}
Limit = ("\\lim"/"lim") op:[_^] limit:Arg {return [{kind:'lim',base:[run('lim','p')],limit,below:op==='_'}]}
AtomSimple = mode:("\\mathrm"/"\\text"/"\\mathit"/"\\mathbf"/"\\boldsymbol") "{" value:$([^{}]+) "}" {
 return [run(value,({'\\mathit':'i','\\mathbf':'b','\\boldsymbol':'bi'})[mode]??'p')];
}
 / '"' value:$([^"]+) '"' {return [run(value,'p')]}
 / "\\," {return [{kind:'run',text:' '}]}
 / " " {return [{kind:'run',text:' '}]}
 / "\\" name:$([a-zA-Z]+) &{return Object.hasOwn(symbols,name)} {return [run(symbols[name])]}
 / value:[^\\(){}\[\]^_/&@," \r\n\t▒〖〗■█√∑∏∫|] {return [run(value)]}
_ = [ \t\r\n]*
