var e={37(e,t,r){
const o={"./Components":()=>r.e(160).then(()=>()=>r(160))},n=(e,t)=>(r.R=t,t=r.o(o,e)?o[e]():Promise.resolve().then(()=>{
throw new Error(`Module "${e}" does not exist in container.`)
}),r.R=void 0,t),s=(e,t)=>{
if(!r.S){
return;
}const o="default",n=r.S[o];if(n&&n!==e){
throw new Error("Container initialization failed as it has already been initialized with a different share scope");
}return r.S[o]=e,r.I(o,t)
};r.d(t,{get:()=>n,init:()=>s})
}};const t={};function r(o){
const n=t[o];if(void 0!==n){
return n.exports;
}const s=t[o]={exports:{}};return e[o](s,s.exports,r),s.exports
}r.m=e,r.c=t,r.d=(e,t)=>{
for(var o in t){
r.o(t,o)&&!r.o(e,o)&&Object.defineProperty(e,o,{enumerable:!0,get:t[o]})
}
},r.f={},r.e=e=>Promise.all(Object.keys(r.f).reduce((t,o)=>(r.f[o](e,t),t),[])),r.o=(e,t)=>Object.prototype.hasOwnProperty.call(e,t),(()=>{
r.S={};const e={},t={};r.I=(o,n)=>{
n=n||[];const s=t[o]=t[o]||{};if(n.indexOf(s)>=0){
return;
}if(n.push(s),e[o]){
return e[o];
}r.o(r.S,o)||(r.S[o]={}),r.S[o];const i=[];return e[o]=i.length?Promise.all(i).then(()=>e[o]=1):1
}
})(),(()=>{
var e=e=>{
var t=e=>e.split(".").map(e=>+e==e?+e:e),r=/^([^-+]+)?(?:-([^+]+))?(?:\+(.+))?$/.exec(e),o=r[1]?t(r[1]):[];return r[2]&&(o.length++,o.push.apply(o,t(r[2]))),r[3]&&(o.push([]),o.push.apply(o,t(r[3]))),o
};const t=(t,r,o)=>{
const n=o?(e=>Object.keys(e).reduce((t,r)=>(e[r].eager&&(t[r]=e[r]),t),{}))(t[r]):t[r];return Object.keys(n).reduce((t,r)=>!t||!n[t].loaded&&((t,r)=>{
for(var o=e(t),n=e(r),s=0;;){
if(s>=o.length){
return s<n.length&&"u"!=(typeof n[s])[0];
}var i=o[s],a=(typeof i)[0];if(s>=n.length){
return"u"==a;
}var c=n[s],u=(typeof c)[0];if(a!=u){
return"o"==a&&"n"==u||"s"==u||"u"==a;
}if("o"!=a&&"u"!=a&&i!=c){
return i<c;
}s++
}
})(t,r)?r:t,0)
},o=(e,t,r)=>r?r():((e,t)=>(e=>{
throw new Error(e)
})(`Shared module ${t} doesn't exist in shared scope ${e}`))(e,t),n=/*#__PURE__*/(e=>(t,o,n,s,i)=>{
const a=r.I(t);return a?.then&&!n?a.then(e.bind(e,t,r.S[t],o,!1,s,i)):e(t,r.S[t],o,n,s,i)
})((e,n,s,i,a)=>{
if(!((e,t)=>e&&r.o(e,t))(n,s)){
return o(e,s,a);
}const c=t(n,s,i);return(u=n[s][c]).loaded=1,u.get();var u
}),s={},i={403:()=>n("default","react",!1),701:()=>n("default","@iobroker/json-config",!1),734:()=>n("default","@iobroker/gui-components",!1),847:()=>n("default","@mui/material",!1)},a={160:[403,701,734,847]},c={};r.f.consumes=(e,t)=>{
r.o(a,e)&&a[e].forEach(e=>{
if(r.o(s,e)){
return t.push(s[e]);
}if(!c[e]){
const o=t=>{
s[e]=0,r.m[e]=o=>{
delete r.c[e],o.exports=t()
}
};c[e]=!0;const n=t=>{
delete s[e],r.m[e]=o=>{
throw delete r.c[e],t
}
};try{
const r=i[e]();r.then?t.push(s[e]=r.then(o).catch(n)):o(r)
}catch(e){
n(e)
}
}
})
}
})(),(()=>{
const e={160:()=>import("./160.mjs")},t={403:0},o=e=>{
let{__webpack_esm_ids__:o,__webpack_esm_modules__:n,__webpack_esm_runtime__:s}=e;var i,a,c=0;for(i in n){
r.o(n,i)&&(r.m[i]=n[i]);
}for(s&&s(r);c<o.length;c++){
a=o[c],r.o(t,a)&&t[a]&&t[a][0](),t[a]=0
}
};r.f.j=(n,s)=>{
let i=r.o(t,n)?t[n]:void 0;if(0!==i){
if(i){
s.push(i[1]);
}else{
const r=Promise.race([e[n]().then(o,e=>{
throw 0!==t[n]&&(t[n]=void 0),e
}),new Promise(e=>i=t[n]=[e])]);s.push(i[1]=r)
}
}
}
})();let o=r(37);const n=o.get,s=o.init;export{n as get,s as init};