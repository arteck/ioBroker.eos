export const __webpack_esm_ids__=[160];export const __webpack_esm_modules__={569(e,t,i){
const{activeInstructions:s}=i(494),{configuredGroups:r}=i(513),{EosReadings:a}=i(894);e.exports={validateConfig:function(e){
for(const[t,i]of[["pollInterval",5],["requestTimeout",1],["maxPlanAge",1],["maxMeasurementAge",1]]){
if(!Number.isInteger(e[t])||e[t]<i||e[t]>2147483){
throw new Error(`${t} must be an integer between ${i} and 2147483 seconds`);
}
}if(!Array.isArray(e.measurements)||!Array.isArray(e.devices)){
throw new Error("Measurement and device mappings must be arrays");
}const t=new Set;for(const i of e.measurements){
if(!i||"string"!=typeof i.stateId||"string"!=typeof i.key||!i.key||"number"!=typeof i.factor||!Number.isFinite(i.factor)){
throw new Error("Each measurement needs a state ID (or an empty string), EOS key and numeric factor");
}if(t.has(i.key)){
throw new Error(`Duplicate measurement key: ${i.key}`);
}t.add(i.key)
}const i=new Set,s=new Set;for(const t of e.devices){
if("string"!=typeof t.resourceId||!/^[A-Za-z0-9_-]+$/.test(t.resourceId)||"string"!=typeof t.modeState||!t.modeState){
throw new Error("Each device needs a resource ID containing only letters, digits, _ or - and a mode state");
}if(i.has(t.resourceId)){
throw new Error(`Duplicate resource: ${t.resourceId}`);
}i.add(t.resourceId);for(const e of[t.modeState,t.factorState,t.thresholdState].filter(Boolean)){
if(s.has(e)){
throw new Error(`Output state is mapped more than once: ${e}`);
}s.add(e)
}let e;try{
e=JSON.parse(t.modes)
}catch{
throw new Error(`Invalid mode mapping JSON for ${t.resourceId}`)
}if(!e||"object"!=typeof e||Array.isArray(e)||!Object.keys(e).length||Object.values(e).some(e=>!["boolean","string","number"].includes(typeof e)||"number"==typeof e&&!Number.isFinite(e))){
throw new Error(`Mode mapping for ${t.resourceId} must be a non-empty object of scalar values`);
}t.parsedModes=e
}for(const t of e.measurements){
if(s.has(t.stateId)){
throw new Error(`Measurement state is also a device output: ${t.stateId}`)
}
}
}}
},513(e){
const t=[["inverters","Inverters"],["batteries","Batteries"],["electric_vehicles","Electric vehicles"],["home_appliances","Home appliances"],["heat_sources","Heat sources"]];e.exports={configuredGroups:function(e){
const i=e?.devices;if(!i||"object"!=typeof i||Array.isArray(i)){
throw new Error("EOS configuration does not contain supported device collections");
}const s=t.flatMap(([e,t])=>{
const s=i[e];if(null==s){
return[];
}const r=Array.isArray(s)?s.map(e=>[e?.device_id,e]):"object"==typeof s?Object.entries(s):null;if(!r||r.some(([e,t])=>"string"!=typeof e||!e||!t||"object"!=typeof t||Array.isArray(t))){
throw new Error(`Unsupported EOS device collection: ${e}`);
}if("heat_sources"===e){
const i=r.filter(([e,t])=>"heat_pump"===t.kind),s=r.filter(([e,t])=>"heat_pump"!==t.kind);return[...i.length?[{key:"heat_pumps",title:"Heat pumps",entries:i,thermal:!0}]:[],...s.length?[{key:e,title:t,entries:s,thermal:!0}]:[]]
}return r.length?[{key:e,title:t,entries:r}]:[]
}),r=s.flatMap(e=>e.entries.map(([e])=>e));if(new Set(r).size!==r.length){
throw new Error("EOS device IDs are not unique across device types");
}return s
}}
},894(e){
function t(e,t,i){
if(!e||"object"!=typeof e.data||!e.data||Array.isArray(e.data)){
throw new Error("EOS returned an invalid series");
}return Object.entries(e.data).map(([e,t])=>{
const i=Date.parse(e);if(!/(?:Z|[+-]\d\d:\d\d)$/i.test(e)||!Number.isFinite(i)||null!==t&&!["string","number","boolean"].includes(typeof t)||"number"==typeof t&&!Number.isFinite(t)){
throw new Error("EOS returned an invalid series sample");
}return{timestamp:e,time:i,value:t}
}).filter(e=>e.time>=t&&e.time<i&&null!==e.value).sort((e,t)=>e.time-t.time)
}e.exports={EosReadings:class{
constructor(e,t,i,s,r){
this.adapter=e,this.client=t,this.config=i,this.clock=s,this.isStopping=r
}async createStates(){
for(const e of["measurements","predictions"]){
await this.adapter.setObjectNotExistsAsync(e,{type:"channel",common:{name:e},native:{}});
}for(const[e,t,i]of[["info.readingsError","EOS readings refresh error","text"],["info.readingsUpdated","Last complete EOS readings refresh","date"]]){
await this.adapter.setObjectNotExistsAsync(e,{type:"state",common:{name:t,type:"string",role:i,read:!0,write:!1},native:{}})
}
}async ensureChannel(e,t,i){
await this.adapter.setObjectNotExistsAsync(e,{type:"channel",common:{name:t},native:{eosKey:t}});const s=[["value","Last EOS value at or before refresh time","mixed","value"],["timestamp","Timestamp of last EOS value","string","date"],["available","Value available at last refresh","boolean","indicator"],["error","Last refresh error for this EOS key","string","text"],["updated","Time this EOS key was last refreshed","string","date"],[i?"series":"fresh",i?"EOS forecast series":"Measurement is within maximum age",i?"string":"boolean",i?"json":"indicator"]];for(const[t,i,r,a]of s){
await this.adapter.setObjectNotExistsAsync(`${e}.${t}`,{type:"state",common:{name:i,type:r,role:a,read:!0,write:!1},native:{}})
}
}async refreshKind(e,i){
const s=this.clock(),r="prediction"===e,a=s-(r?864e5:Math.max(864e5,1e3*this.config.maxMeasurementAge)),n=s+(r?1728e5:1),o=await(r?this.client.predictionKeys():this.client.measurementKeys()),l=[...new Set(o)].filter(e=>"date_time"!==e);if(l.length>500){
throw new Error(`EOS returned too many ${e} keys (${l.length})`);
}if(!r){
for(const e of i){
e.socKey&&!l.includes(e.socKey)&&this.adapter.log.warn(`EOS measurement key ${e.socKey} for ${e.id} is missing; the state of charge cannot be checked.`);
}
}const d=[];for(let o=0;o<l.length;o+=5){
if(this.isStopping()){
return d;
}const c=l.slice(o,o+5);(await Promise.allSettled(c.map(async o=>{
if(!/^[A-Za-z0-9_-]+$/.test(o)){
throw new Error("key cannot be represented safely in ioBroker");
}const l=[`${r?"predictions":"measurements"}.${o}`];if(!r){
for(const e of i){
e.measurementKeys.includes(o)&&l.push(`devices.${e.id}.measurements.${o}`);
}
}for(const e of l){
if(e.startsWith("devices.")){
const t=e.slice(0,e.lastIndexOf("."));await this.adapter.setObjectNotExistsAsync(t,{type:"channel",common:{name:"EOS measurements"},native:{}})
}await this.ensureChannel(e,o,r)
}let d,c;try{
d=await this.client.series(e,o,a,n),c=t(d,a,n)
}catch(e){
if(!this.isStopping()){
for(const t of l){
await this.adapter.setStateAsync(`${t}.available`,!1,!0),r||await this.adapter.setStateAsync(`${t}.fresh`,!1,!0),await this.adapter.setStateAsync(`${t}.error`,e instanceof Error?e.message:String(e),!0);
}
}throw e
}const p=c.filter(e=>e.time<=s).at(-1);if(!this.isStopping()){
!r&&i.some(e=>e.socKey===o)&&(!p||s-p.time>1e3*this.config.maxMeasurementAge||"number"!=typeof p.value||p.value<0||p.value>1)&&this.adapter.log.warn(`EOS measurement ${o} is missing, older than the adapter's maximum measurement age, or not a valid 0-1 state of charge. Check the EOS measurement source.`);for(const e of l){
await this.adapter.setStateAsync(`${e}.value`,p?.value??null,!0),await this.adapter.setStateAsync(`${e}.timestamp`,p?.timestamp??"",!0),await this.adapter.setStateAsync(`${e}.available`,Boolean(p),!0),await this.adapter.setStateAsync(`${e}.error`,"",!0),await this.adapter.setStateAsync(`${e}.updated`,new Date(s).toISOString(),!0),r?await this.adapter.setStateAsync(`${e}.series`,JSON.stringify(Object.fromEntries(c.map(e=>[e.timestamp,e.value]))),!0):await this.adapter.setStateAsync(`${e}.fresh`,Boolean(p&&s-p.time<=1e3*this.config.maxMeasurementAge),!0)
}
}
}))).forEach((t,i)=>{
if("rejected"===t.status){
const s=t.reason;d.push(`${e} ${c[i]}: ${s instanceof Error?s.message:String(s)}`)
}
})
}return d
}async refresh(e){
const t=[];for(const i of["measurement","prediction"]){
try{
t.push(...await this.refreshKind(i,e))
}catch(e){
t.push(`${i}: ${e instanceof Error?e.message:String(e)}`)
}
}if(!this.isStopping()){
if(t.length){
const e=t.join("; ");this.adapter.log.warn(`EOS readings refresh failed: ${e}`),await this.adapter.setStateAsync("info.readingsError",e,!0)
}else {
await this.adapter.setStateAsync("info.readingsUpdated",new Date(this.clock()).toISOString(),!0),await this.adapter.setStateAsync("info.readingsError","",!0)
}
}
}
}}
},689(e){
const t=new Set(["token","access_token","api_key","apikey","password","passwd","secret","dsn","sesskey","eosdash_sesskey"]),i=["_token","_password","_secret","_api_key","_apikey","_sesskey"],s=new Set([".","..","__proto__","prototype","constructor"]);function r(e,t){
const i=new Set;for(;e&&"object"==typeof e;){
if("string"==typeof e.$ref){
const s="#/components/schemas/";if(!e.$ref.startsWith(s)||i.has(e.$ref)){
return null;
}i.add(e.$ref),e=t[e.$ref.slice(s.length)]
}else{
if(!Array.isArray(e.anyOf)){
return e;
}{const t=e.anyOf.filter(e=>"null"!==e.type);if(1!==t.length){
return null;
}e=t[0]}
}
}return null
}e.exports={isSecret:function(e){
const s=e.toLowerCase();return t.has(s)||i.some(e=>s.endsWith(e))
},schemaAtPath:function(e,t,i=!1){
if(!Array.isArray(t)||!t.length||t.some(e=>"string"!=typeof e||!e||e.includes("/")||s.has(e))){
throw new Error("Invalid EOS configuration path");
}const a=e?.components?.schemas;let n=e?.paths?.["/v1/config"]?.put?.requestBody?.content?.["application/json"]?.schema;if(!a||!n){
throw new Error("EOS does not provide a supported configuration schema");
}for(const e of t){
if(n?.readOnly){
throw new Error("EOS configuration path is not editable");
}if(n=r(n,a),!n||n.readOnly){
throw new Error("EOS configuration path is not editable");
}if("array"===n.type&&/^\d+$/.test(e)){
n=n.items;
}else if(n.properties&&Object.hasOwn(n.properties,e)){
n=n.properties[e];
}else{
if(!n.additionalProperties||"object"!=typeof n.additionalProperties){
throw new Error("EOS configuration path is not in the writable schema");
}n=n.additionalProperties
}
}const o=n;if(n=r(n,a),!n||n.readOnly||o?.readOnly){
throw new Error("EOS configuration path is not editable");
}return i?o:{...n,...o}
},configurationHints:function(e){
const t=[];"PREDICTION"===e.ems?.mode?t.push("EOS prediction mode updates forecasts but does not generate a new optimization plan."):"DISABLED"===e.ems?.mode&&t.push("EOS energy management is disabled; automatic optimization does not run."),e.general&&Object.hasOwn(e.general,"latitude")&&Object.hasOwn(e.general,"longitude")&&(null==e.general.latitude||null==e.general.longitude)&&t.push("EOS location is incomplete"),e.elecprice&&Object.hasOwn(e.elecprice,"provider")&&!e.elecprice.provider&&t.push("No EOS electricity price provider is selected"),e.load&&Object.hasOwn(e.load,"provider")&&!e.load.provider&&t.push("No EOS load forecast provider is selected");for(const[i,s]of[["batteries","effective_nominal_capacity_wh"],["electric_vehicles","effective_nominal_capacity_wh"],["inverters","effective_nominal_power_w"]]){
const r=e.devices?.[i];if(r&&"object"==typeof r){
for(const[e,i]of Object.entries(r)){
i&&Object.hasOwn(i,s)&&null==i[s]&&t.push(`${e}: ${s} is not set`)
}
}
}return t
}}
},232(e){
e.exports={mergeMeasurementKeys:function(e,t){
if(!Array.isArray(e)||e.some(e=>!e||"object"!=typeof e||Array.isArray(e))){
throw new Error("Current measurement mappings are invalid");
}if(!Array.isArray(t)||t.some(e=>"string"!=typeof e||!e.trim())){
throw new Error("EOS returned an invalid measurement key list");
}const i=t.filter(e=>"date_time"!==e);if(!i.length){
throw new Error("EOS returned no measurement keys; configure measurement channels or devices in EOS");
}const s=new Set(e.map(e=>e.key)),r=[];for(const e of i){
s.has(e)||(r.push({stateId:"",key:e,factor:1}),s.add(e));
}return r.length?[...e,...r]:null
}}
},494(e){
const t=new Set(["FRBCInstruction","DDBCInstruction","OMBCInstruction"]);function i(e,t){
if("string"!=typeof e||!/(?:Z|[+-]\d\d:\d\d)$/i.test(e)){
throw new Error(`${t} must include a timezone`);
}const i=Date.parse(e);if(!Number.isFinite(i)){
throw new Error(`${t} is invalid`);
}return i
}e.exports={activeInstructions:function(e,s,r){
if(!e||"object"!=typeof e||!Array.isArray(e.instructions)){
throw new Error("EOS plan has no instruction list");
}const a=i(e.generated_at,"generated_at");if(a>s||s-a>1e3*r){
throw new Error("EOS plan is in the future or too old");
}if(null!=e.valid_from&&i(e.valid_from,"valid_from")>s){
throw new Error("EOS plan is not active yet");
}if(null!=e.valid_until&&i(e.valid_until,"valid_until")<=s){
throw new Error("EOS plan has expired");
}const n=new Map;for(const t of e.instructions){
if(!t||"string"!=typeof t.resource_id||!t.resource_id){
throw new Error("EOS instruction has no resource_id");
}const e=i(t.execution_time,"execution_time");if(e>s){
continue;
}const r=n.get(t.resource_id);if(r&&r.time===e){
throw new Error(`Multiple simultaneous instructions for ${t.resource_id}`);
}(!r||e>r.time)&&n.set(t.resource_id,{instruction:t,time:e})
}return new Map([...n].map(([e,i])=>{
const s=i.instruction;if(!t.has(s.type)){
throw new Error(`Unsupported instruction type ${s.type} for ${e}`);
}if(!0===s.abnormal_condition){
throw new Error(`Instruction for ${e} reports an abnormal condition`);
}if("string"!=typeof s.operation_mode_id||!s.operation_mode_id||"number"!=typeof s.operation_mode_factor||!Number.isFinite(s.operation_mode_factor)||s.operation_mode_factor<0||s.operation_mode_factor>1){
throw new Error(`Invalid instruction for ${e}`);
}if(null!=s.peak_shaving_threshold_w&&("number"!=typeof s.peak_shaving_threshold_w||!Number.isFinite(s.peak_shaving_threshold_w)||s.peak_shaving_threshold_w<0)){
throw new Error(`Invalid peak shaving threshold for ${e}`);
}return[e,s]
}))
}}
},160(e,t,i){
const s=i(403),r=i(847),{DialogSelectID:a,I18n:n}=i(734),{ConfigGeneric:o}=i(701),{createMeasurementEditor:l}=i(13),{createConfigurationEditor:d}=i(988),{createDeviceEditor:c}=i(845);e.exports={default:{MeasurementEditor:l(s,o,r,a,n),ConfigurationEditor:d(s,o,r,n),DeviceEditor:c(s,o,r,a,n)}}
},988(e,t,i){
const{schemaAtPath:s,isSecret:r,configurationHints:a}=i(689),n=new Set(["general","cache","database","ems","logging","devices","thermal","measurement","optimization","prediction","presence","elecfee","elecprice","feedintariff","load","pvforecast","weather","server","utils","adapter","eosdash"]);e.exports={createConfigurationEditor:function(e,t,i,o){
const l=e.createElement,{Button:d,TextField:c,Tabs:p,Tab:h}=i;return class extends t{
constructor(e){
super(e),this.state={...this.state,loading:!1,error:"",notice:"",config:null,openApi:null,section:"",editing:null,controlBlocked:!1},this.mounted=!1
}async componentDidMount(){
this.mounted=!0;try{
await super.componentDidMount(),this.mounted&&this.props.alive&&await this.reload()
}catch(e){
this.mounted&&this.setState({error:String(e.message||e)})
}
}componentDidUpdate(e){
!e.alive&&this.props.alive&&this.reload()
}componentWillUnmount(){
this.mounted=!1,super.componentWillUnmount()
}async send(e,t){
const{socket:i,adapterName:s,instance:r}=this.props.oContext,a=await i.sendTo(`${s}.${r}`,e,t);if(!a||"object"!=typeof a){
throw new Error("No response from the adapter");
}return a
}async reload(){
if(!this.state.loading&&this.props.alive){
this.setState({loading:!0,error:"",notice:""});try{
const e=await this.send("getEosConfiguration",null);if(e.error){
throw new Error(e.error);
}if(this.mounted){
const t=Object.keys(e.config);this.setState({config:e.config,openApi:e.openApi,section:t.includes(this.state.section)?this.state.section:t[0]||"",controlBlocked:e.controlBlocked,editing:null})
}
}catch(e){
this.mounted&&this.setState({error:String(e.message||e)})
}finally{
this.mounted&&this.setState({loading:!1})
}
}
}beginEdit(e,t,i){
const s=r(e[e.length-1])||"password"===i.format;this.setState({editing:{path:e,expected:t,schema:i,secret:s,text:s?"":"string"==typeof t?t:JSON.stringify(t)},notice:"",error:""})
}editValue(e){
try{
return e.secret||"string"===e.schema.type?e.text:JSON.parse(e.text)
}catch{
throw new Error(o.t("Enter a valid JSON value"))
}
}formatSchemaError(e){
const t={type:"Expected type",enum:"Value is not one of the allowed values",minimum:"Minimum",maximum:"Maximum",exclusiveMinimum:"Must be greater than",exclusiveMaximum:"Must be less than",minLength:"Minimum length",maxLength:"Maximum length",minItems:"Minimum number of items",maxItems:"Maximum number of items",required:"Required property missing",pattern:"Value does not match the required pattern",anyOf:"Value does not match any allowed schema"},i=e.params?.limit??e.params?.type??e.params?.missingProperty,s=t[e.keyword]?o.t(t[e.keyword]):e.message;return`${e.path||"/"}: ${s}${void 0===i?"":`: ${i}`}`
}async validate(){
const e=this.state.editing;if(!e||this.state.loading||!this.props.alive){
return;
}let t;try{
t=this.editValue(e)
}catch(e){
return void this.setState({error:e.message,notice:""})
}this.setState({loading:!0,error:"",notice:""});try{
const i=await this.send("validateEosConfiguration",{path:e.path,expected:e.expected,value:t});if(i.error){
throw new Error(i.error);
}if(!0!==i.valid&&!1!==i.valid){
throw new Error("Invalid validation response from the adapter");
}if(this.mounted){
if(i.valid){
this.setState({notice:o.t("Schema check passed. EOS-specific rules, formats and dependencies are not checked; EOS validates again when saving.")});
}else{
const e=Array.isArray(i.errors)?i.errors.map(e=>this.formatSchemaError(e)).join("\n"):"";this.setState({error:`${o.t("Schema check failed")}: ${e}`})
}
}
}catch(e){
this.mounted&&this.setState({error:String(e.message||e)})
}finally{
this.mounted&&this.setState({loading:!1})
}
}async save(){
const e=this.state.editing;if(!e||this.state.loading){
return;
}let t;try{
t=this.editValue(e)
}catch(e){
return void this.setState({error:e.message,notice:""})
}if(window.confirm(o.t("Apply this EOS setting and save the current EOS configuration? Device control will be blocked."))){
this.setState({loading:!0,error:"",notice:""});try{
const i=await this.send("updateEosConfiguration",{path:e.path,expected:e.expected,value:t});if(!this.mounted){
return;
}this.setState({controlBlocked:i.controlBlocked??this.state.controlBlocked,editing:null});let s="";i.error||!i.persisted?(s=`${o.t(i.applied?"Change applied, but saving or plan protection failed":"Change failed or its result is unknown")}: ${i.error||""}`,this.setState({error:s})):this.setState({notice:o.t("Saved in EOS. Changes usually apply at runtime; some settings may require an EOS restart. Review a new plan before resuming device control.")});try{
const e=await this.send("getEosConfiguration",null);if(e.error){
throw new Error(e.error);
}this.mounted&&this.setState({config:e.config,openApi:e.openApi,controlBlocked:e.controlBlocked})
}catch(e){
this.mounted&&this.setState({error:`${s?`${s}; `:""}${o.t("Could not reload EOS configuration")}: ${String(e.message||e)}`})
}
}catch(e){
this.mounted&&this.setState({error:String(e.message||e),editing:null})
}finally{
this.mounted&&this.setState({loading:!1})
}
}
}async resume(){
if(!this.state.loading&&window.confirm(o.t("Have you reviewed the new EOS plan and want to resume device control?"))){
this.setState({loading:!0,error:"",notice:""});try{
const e=await this.send("resumeDeviceControl",null);if(e.error){
throw new Error(e.error);
}this.mounted&&this.setState({controlBlocked:!1,notice:o.t("Device control is unlocked")})
}catch(e){
this.mounted&&this.setState({error:String(e.message||e)})
}finally{
this.mounted&&this.setState({loading:!1})
}
}
}renderValue(e,t){
let i=null;try{
i=s(this.state.openApi,e)
}catch{}const r=e[e.length-1],a=t&&"object"==typeof t&&!Array.isArray(t),n=this.state.editing?.path.join("/")===e.join("/");if(a&&!n){
return l("details",{key:e.join("/"),open:1===e.length,style:{margin:"8px 0",border:"1px solid #8888",borderRadius:4}},l("summary",{style:{cursor:"pointer",padding:"10px 12px",fontWeight:"bold",backgroundColor:"#8882",borderRadius:3}},r),i?l(d,{disabled:this.state.loading||!this.props.alive,onClick:()=>this.beginEdit(e,t,i)},o.t("Edit object as JSON")):null,...Object.entries(t).map(([t,i])=>this.renderValue([...e,t],i)));
}const p=null===t?o.t("Not set"):"string"==typeof t?t:JSON.stringify(t);return l("div",{key:e.join("/"),style:{padding:8,borderBottom:"1px solid #8884"}},l("strong",null,r),i?.description?l("div",null,i.description):null,n?l("div",null,l(c,{fullWidth:!0,multiline:!this.state.editing.secret&&"string"!==i.type,type:this.state.editing.secret?"password":"text",value:this.state.editing.text,disabled:this.state.loading,onChange:e=>this.setState({editing:{...this.state.editing,text:e.target.value},error:"",notice:""})}),l(d,{disabled:this.state.loading||!this.props.alive,onClick:()=>{
this.validate()
}},o.t("Check value")),l(d,{disabled:this.state.loading,onClick:()=>{
this.save()
}},o.t("Save in EOS")),l(d,{disabled:this.state.loading,onClick:()=>this.setState({editing:null,error:"",notice:""})},o.t("Cancel"))):l("div",null,p,i?l(d,{disabled:this.state.loading||!this.props.alive,onClick:()=>this.beginEdit(e,t,i)},o.t("Edit")):l("small",null,` (${o.t("Read only")})`)))
}render(){
const{config:t,section:i,loading:s,controlBlocked:r}=this.state;return l("div",{style:{width:"100%"}},l("p",null,o.t("EOS settings are applied and saved separately from ioBroker settings.")),l(d,{disabled:s||!this.props.alive,onClick:()=>{
this.reload()
}},o.t("Refresh EOS configuration")),r?l(d,{disabled:s||!this.props.alive,onClick:()=>{
this.resume()
}},o.t("Resume device control")):null,r?l("p",{role:"status"},o.t("Device control is blocked until a new plan has been reviewed.")):null,this.state.error?l("p",{role:"alert",style:{whiteSpace:"pre-wrap"}},this.state.error):null,this.state.notice?l("p",{role:"status"},this.state.notice):null,t?a(t).map(e=>l("p",{key:e,role:"status"},o.t(e))):null,s?l("p",null,o.t("Loading")):null,t&&i?l(e.Fragment,null,l(p,{value:i,onChange:(e,t)=>this.setState({section:t,editing:null,error:"",notice:""}),variant:"scrollable",scrollButtons:"auto"},...Object.keys(t).map(e=>l(h,{key:e,value:e,disabled:s,label:n.has(e)?o.t(`EOS section ${e}`):e}))),this.renderValue([i],t[i])):null)
}
}
}}
},845(e,t,i){
const{validateConfig:s}=i(569),{configuredGroups:r}=i(513);e.exports={createDeviceEditor:function(e,t,i,a,n){
const o=e.createElement,{Button:l,TextField:d,Tabs:c,Tab:p}=i;return class extends t{
constructor(e){
super(e),this.state={...this.state,groups:[],selected:"other",loading:!1,error:"",picker:null,draftMappings:null,applying:!1,loadedUrl:""},this.mounted=!1,this.draftSource=null,this.draftMappings=null,this.applying=!1
}async componentDidMount(){
this.mounted=!0;try{
await super.componentDidMount(),this.mounted&&this.props.alive&&await this.reload()
}catch(e){
this.mounted&&this.setState({error:String(e.message||e),groups:[],selected:"other"})
}
}componentDidUpdate(e){
!e.alive&&this.props.alive&&this.reload()
}componentWillUnmount(){
this.mounted=!1,super.componentWillUnmount()
}async reload(){
if(!this.state.loading&&this.props.alive){
this.setState({loading:!0,error:""});try{
const{adapterName:e,instance:t,socket:i}=this.props.oContext,s=this.props.data?.eosUrl,a=this.props.data?.requestTimeout;if("string"!=typeof s||!s.trim()){
throw new Error("Enter and save an EOS API URL before loading devices");
}const n=await i.sendTo(`${e}.${t}`,"loadEosConfiguration",{eosUrl:s.trim(),requestTimeout:a});if(!n||"object"!=typeof n||n.error){
throw new Error(n?.error||"No response from the adapter");
}const o=r(n.config);if(this.mounted){
const e=o.some(e=>e.key===this.state.selected)?this.state.selected:o[0]?.key||"other";this.setState({groups:o,selected:e,loadedUrl:s.trim()})
}
}catch(e){
this.mounted&&this.setState({error:String(e.message||e),loadedUrl:""})
}finally{
this.mounted&&this.setState({loading:!1})
}
}
}commit(e){
this.applying||(null===this.draftSource&&(this.draftSource=JSON.stringify(this.props.data.devices||[])),this.draftMappings=e,this.setState({draftMappings:e,error:""}))
}async applyMappings(){
const e=this.draftMappings;if(e&&!this.applying){
try{
if(this.draftSource!==JSON.stringify(this.props.data.devices||[])){
throw new Error("Device mappings changed while editing; discard the draft and try again");
}s({...this.props.data,devices:e.map(e=>({...e}))}),this.applying=!0,this.setState({applying:!0,error:""}),await new Promise((t,i)=>{
Promise.resolve(this.onChange("devices",e,t)).catch(i)
}),this.draftSource=null,this.draftMappings=null,this.mounted&&this.setState({draftMappings:null})
}catch(e){
this.mounted&&this.setState({error:String(e.message||e)})
}finally{
this.applying=!1,this.mounted&&this.setState({applying:!1})
}
}
}update(e,t,i){
const s=this.draftMappings||this.props.data.devices||[];this.commit(s.map((s,r)=>r===e?{...s,[t]:i}:s))
}renderMapping(e,t,i){
return o("div",{key:t,style:{padding:8,border:"1px solid #8884"}},...[["resourceId","EOS resource ID"],["modeState","Mode state ID"],["modes","Mode values (JSON object)"],["factorState","Factor state ID"],["thresholdState","Threshold state ID (optional)"]].map(([s,r])=>o("div",{key:s},o(d,{label:n.t(r),value:e[s]||"",fullWidth:!0,disabled:this.state.applying||"resourceId"===s&&i,onChange:e=>this.update(t,s,e.target.value)}),s.endsWith("State")?o(l,{disabled:this.state.applying,onClick:()=>this.setState({picker:{index:t,field:s}})},"..."):null)),o(l,{disabled:this.state.applying,onClick:()=>this.commit((this.draftMappings||this.props.data.devices||[]).filter((e,i)=>i!==t))},n.t("Remove")))
}addMapping(e){
const t=this.draftMappings||this.props.data.devices||[];this.commit([...t,{resourceId:e,modeState:"",modes:"{}",factorState:"",thresholdState:""}])
}render(){
const{groups:e,selected:t,loading:i,picker:s}=this.state,r=this.state.draftMappings||this.props.data.devices||[],d=this.props.oContext,h=new Set(e.flatMap(e=>e.entries.map(([e])=>e))),u=e.find(e=>e.key===t),m=r.map((e,t)=>({mapping:e,index:t})).filter(e=>!h.has(e.mapping.resourceId)),f=s&&r[s.index];return o("div",{style:{width:"100%"}},o(l,{disabled:i||!this.props.alive,onClick:()=>{
this.reload()
}},n.t("Load EOS devices")),this.state.error?o("p",{role:"alert"},this.state.error):null,this.state.loadedUrl?o("p",{role:"status"},`${n.t("EOS devices loaded from")} ${this.state.loadedUrl}`):null,o("p",null,n.t("Configure exact device modes and states; EOS device detection does not enable control.")),this.state.draftMappings?o("div",null,o("p",{role:"status"},n.t("Device mapping changes are a draft until applied and saved in ioBroker.")),o(l,{disabled:this.state.applying,onClick:()=>{
this.applyMappings()
}},n.t("Apply device mappings")),o(l,{disabled:this.state.applying,onClick:()=>{
this.draftSource=null,this.draftMappings=null,this.setState({draftMappings:null,error:"",picker:null})
}},n.t("Discard device mapping draft"))):null,o(c,{value:t,onChange:(e,t)=>this.setState({selected:t}),variant:"scrollable",scrollButtons:"auto"},...e.map(e=>o(p,{key:e.key,value:e.key,label:n.t(e.title)})),o(p,{value:"other",label:n.t("Other mappings")})),u?u.entries.map(([e,t])=>{
const i=r.map((e,t)=>({mapping:e,index:t})).filter(t=>t.mapping.resourceId===e);return o("div",{key:e},o("h4",null,e),u.thermal?o("p",null,n.t("Heat sources are displayed only; this adapter does not implement thermal-plan control.")):null,o("details",null,o("summary",null,n.t("EOS device settings")),o("pre",{style:{whiteSpace:"pre-wrap"}},JSON.stringify(t,null,2))),i.length?i.map(e=>this.renderMapping(e.mapping,e.index,!0)):u.thermal?null:o(l,{disabled:this.state.applying,onClick:()=>this.addMapping(e)},n.t("Add device mapping")))
}):m.map(e=>this.renderMapping(e.mapping,e.index,!1)),s&&f?o(a,{imagePrefix:void 0===d.imagePrefix?"../..":d.imagePrefix,dialogName:`admin.${d.adapterName}`,themeType:d.themeType,theme:d.theme,types:["state"],socket:d.socket,selected:f[s.field]||"",onClose:()=>this.setState({picker:null}),onOk:e=>{
this.update(s.index,s.field,Array.isArray(e)?e[0]:e),this.setState({picker:null})
}}):null)
}
}
}}
},13(e,t,i){
const{mergeMeasurementKeys:s}=i(232);function r(e){
const t=Array.from(e||"").reduce((e,t)=>e+(t.codePointAt(0)>127?2:1),0);return`calc(${Math.max(12,Math.ceil(1.05*t)+1)}ch + 32px)`
}e.exports={createMeasurementEditor:function(e,t,i,a,n){
const o=e.createElement,{Button:l,TextField:d,Table:c,TableBody:p,TableCell:h,TableHead:u,TableRow:m}=i;return class extends t{
constructor(e){
super(e),this.state={...this.state,loadingKeys:!1,error:"",selectedIndex:null},this.loadingKeys=!1,this.mounted=!1,this.pendingUpdate=Promise.resolve(),this.pendingMappings=null
}async componentDidMount(){
this.mounted=!0;try{
await super.componentDidMount(),this.mounted&&this.props.alive&&await this.loadKeys()
}catch(e){
this.mounted&&this.setState({error:e instanceof Error?e.message:String(e)})
}
}componentDidUpdate(e){
!e.alive&&this.props.alive&&this.loadKeys()
}componentWillUnmount(){
this.mounted=!1,super.componentWillUnmount&&super.componentWillUnmount()
}async loadKeys(){
if(!this.loadingKeys&&this.props.alive){
this.loadingKeys=!0,this.setState({loadingKeys:!0,error:"",selectedIndex:null});try{
if(await this.pendingUpdate,!this.mounted){
return;
}const{adapterName:e,instance:t,socket:i}=this.props.oContext,r=await i.sendTo(`${e}.${t}`,"importMeasurementKeys",null);if(!r||"object"!=typeof r||r.error){
throw new Error(r?.error||"No response from the adapter");
}if(!this.mounted){
return;
}const a=s(this.props.data.measurements,r.keys);a&&await new Promise((e,t)=>{
Promise.resolve(this.onChange("measurements",a,e)).catch(t)
})
}catch(e){
this.mounted&&this.setState({error:e instanceof Error?e.message:String(e)})
}finally{
this.loadingKeys=!1,this.mounted&&this.setState({loadingKeys:!1})
}
}
}updateMapping(e,t,i){
if(this.loadingKeys){
return;
}const s=(this.pendingMappings||this.props.data.measurements).map((s,r)=>r===e?{...s,[t]:i}:s);this.commitMappings(s)
}commitMappings(e){
this.pendingMappings=e,this.forceUpdate();const t=this.pendingUpdate.then(()=>new Promise((t,i)=>{
Promise.resolve(this.onChange("measurements",e,t)).catch(i)
}));this.pendingUpdate=t,t.then(()=>{
this.pendingMappings===e&&(this.pendingMappings=null,this.mounted&&this.forceUpdate())
},e=>{
this.pendingUpdate===t&&(this.pendingUpdate=Promise.resolve(),this.pendingMappings=null),this.mounted&&this.setState({error:e instanceof Error?e.message:String(e)})
})
}removeMapping(e){
this.loadingKeys||this.commitMappings((this.pendingMappings||this.props.data.measurements).filter((t,i)=>i!==e))
}addMapping(){
this.loadingKeys||this.commitMappings([...this.pendingMappings||this.props.data.measurements,{stateId:"",key:"",factor:1}])
}render(){
const e=this.pendingMappings||this.props.data.measurements||[],t=this.state.loadingKeys,i=this.props.oContext,s=this.state.selectedIndex,f=e=>n.t(e);return o("div",{style:{width:"100%"}},o(l,{onClick:()=>{
this.loadKeys()
},disabled:t||!this.props.alive},f("Refresh EOS measurement keys")),o(l,{onClick:()=>this.addMapping(),disabled:t},f("Add measurement")),o("p",null,f("Battery charge level: assign the battery SoC state to its -soc-factor key. If the state is in percent (0–100), use factor 0.01; if it is already 0–1, use factor 1. Check the units.")),t?o("span",null,f("Loading EOS measurement keys")):null,this.props.alive?null:o("div",null,f("Start the adapter instance to load EOS measurement keys")),this.state.error?o("div",{role:"alert",style:{color:i.theme?.palette?.error?.main}},this.state.error):null,o("div",{style:{width:"100%",overflowX:"auto"}},o(c,{size:"small",style:{minWidth:"max-content",tableLayout:"auto"}},o(u,null,o(m,null,...["EOS measurement key","ioBroker state ID","Factor"].map(e=>o(h,{key:e,style:{whiteSpace:"nowrap"}},f(e))))),o(p,null,...e.map((e,i)=>o(m,{key:i},o(h,null,o(d,{value:e.key||"",disabled:t,fullWidth:!0,size:"small",style:{minWidth:r(e.key),fontFamily:"monospace",fontSize:"1rem"},sx:{"& input":{fontFamily:"monospace"}},onChange:e=>this.updateMapping(i,"key",e.target.value)})),o(h,null,o("div",{style:{display:"flex",alignItems:"center",gap:4,minWidth:0}},o(d,{value:e.stateId||"",disabled:t,fullWidth:!0,size:"small",style:{minWidth:r(e.stateId),fontFamily:"monospace",fontSize:"1rem"},sx:{"& input":{fontFamily:"monospace"}},onChange:e=>this.updateMapping(i,"stateId",e.target.value)}),o(l,{disabled:t,style:{flexShrink:0},"aria-label":f("Select ioBroker state"),onClick:()=>this.setState({selectedIndex:i})},"..."))),o(h,{style:{width:1}},o(d,{type:"number",value:e.factor??"",disabled:t,size:"small",style:{width:80},onChange:e=>this.updateMapping(i,"factor",""===e.target.value?null:Number(e.target.value))})),o(h,null,o(l,{disabled:t,onClick:()=>this.removeMapping(i)},f("Remove")))))))),null===s||t?null:o(a,{imagePrefix:void 0===i.imagePrefix?"../..":i.imagePrefix,dialogName:`admin.${i.adapterName}`,themeType:i.themeType,theme:i.theme,types:["state"],socket:i.socket,selected:e[s]?.stateId||"",onClose:()=>this.setState({selectedIndex:null}),onOk:e=>{
this.updateMapping(s,"stateId",Array.isArray(e)?e[0]:e),this.setState({selectedIndex:null})
}}))
}
}
}}
}};