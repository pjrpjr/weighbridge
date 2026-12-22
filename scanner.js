/* Inference Weighbridge — client-side Bill Leak Scanner. No data leaves the browser. */
(function(global){
  const ALIASES = {
    model: ["model","model_name","model_id","模型"],
    input: ["input_tokens","prompt_tokens","prompt","input","n_context_tokens_total","input_token_count"],
    output: ["output_tokens","completion_tokens","completion","output","n_generated_tokens_total","output_token_count"],
    cached: ["cached_tokens","input_cached_tokens","cache_read_input_tokens","cache_read_tokens","prompt_cache_hit_tokens","cached_input_tokens"],
    cacheWrite: ["cache_write_tokens","cache_creation_input_tokens","cache_write_input_tokens"],
    reasoning: ["reasoning_tokens","thinking_tokens","completion_tokens_details.reasoning_tokens","reasoning"],
    cost: ["cost","cost_usd","total_cost","amount","spend","billed_usd","price_usd"],
    requests: ["requests","num_model_requests","n_requests","count","request_count"]
  };
  const DEFAULT_SHARE = {deepseek:0.90, qwen:0.86, glm:0.93, gemini:0.96, claude:0.90, gpt:0.88, "default":0.90};
  function num(v){ if(v===null||v===undefined||v==="") return null; if(typeof v==="number") return isFinite(v)?v:null; const s=String(v).replace(/[$,\s]/g,""); const n=Number(s); return isFinite(n)?n:null; }
  function findKey(row, kind){
    const keys=Object.keys(row);
    for(const a of ALIASES[kind]){
      const k=keys.find(x=>x.toLowerCase().trim()===a.toLowerCase());
      if(k!==undefined) return row[k];
    }
    return undefined;
  }
  function splitCSVLine(line){ const out=[]; let cur="", q=false; for(let i=0;i<line.length;i++){const c=line[i]; if(c==='"'){ if(q && line[i+1]==='"'){cur+='"';i++;} else q=!q; } else if(c===','&&!q){ out.push(cur); cur=""; } else cur+=c; } out.push(cur); return out.map(s=>s.trim()); }
  function parseCSV(text){
    const lines=text.split(/\r?\n/).filter(l=>l.trim().length>0);
    if(lines.length<2) throw new Error("CSV needs a header and at least one data row");
    const delim = (lines[0].split("\t").length > lines[0].split(",").length) ? "\t" : ",";
    const split = delim==="\t" ? (l=>l.split("\t").map(s=>s.trim())) : splitCSVLine;
    const headers=split(lines[0]);
    const rows=[];
    for(let i=1;i<lines.length;i++){
      const cells=split(lines[i]); if(cells.length<2) continue;
      const obj={}; headers.forEach((h,j)=>obj[h]=(cells[j]!==undefined?cells[j]:"")); rows.push(obj);
    }
    return rows;
  }
  function collectJSON(node, out){
    if(Array.isArray(node)){ node.forEach(n=>collectJSON(n,out)); return; }
    if(!node || typeof node!=="object") return;
    const u = (node.usage && typeof node.usage==="object") ? node.usage : node;
    const model = node.model || node.model_name || node.model_id || node.snapshot || null;
    const output = num(u.output_tokens ?? u.completion_tokens ?? u.n_generated_tokens_total ?? u.output_token_count ?? u.output_tokens?.total);
    const input = num(u.input_tokens ?? u.prompt_tokens ?? u.n_context_tokens_total ?? u.input_token_count ?? u.input_tokens?.total);
    if(model && output!==null && input!==null){
      out.push({model: String(model), input, output,
        cached: num(u.cached_tokens ?? u.input_cached_tokens ?? u.cache_read_input_tokens ?? u.prompt_cache_hit_tokens ?? (u.prompt_tokens_details&&u.prompt_tokens_details.cached_tokens) ?? (u.input_tokens_details&&u.input_tokens_details.cached_tokens)) || 0,
        reasoning: num(u.reasoning_tokens ?? (u.completion_tokens_details&&u.completion_tokens_details.reasoning_tokens) ?? u.thinking_tokens ?? (u.output_tokens_details&&u.output_tokens_details.reasoning_tokens)),
        cost: num(node.cost ?? node.cost_usd ?? node.total_cost ?? node.billed_usd ?? node.spend ?? u.cost) });
    }
    for(const k of Object.keys(node)){ const v=node[k]; if(v && typeof v==="object") collectJSON(v,out); }
  }
  function normalizeRows(rawRows){
    return rawRows.map(r=>({model: String(findKey(r,"model") || "unknown"), input: num(findKey(r,"input")) || 0, output: num(findKey(r,"output")) || 0,
      cached: num(findKey(r,"cached")) || 0, cacheWrite: num(findKey(r,"cacheWrite")) || 0, reasoning: num(findKey(r,"reasoning")), cost: num(findKey(r,"cost")), requests: num(findKey(r,"requests")) })).filter(r=>r.input>0 || r.output>0);
  }
  function parseExport(text){
    const t=text.trim(); if(!t) throw new Error("Paste an export or upload a file first");
    if(t[0]==="{" || t[0]==="["){
      let j; try{ j=JSON.parse(t); }catch(e){ throw new Error("Invalid JSON: "+e.message); }
      const out=[]; collectJSON(j,out); if(!out.length) throw new Error("No rows with model + input_tokens + output_tokens found in JSON");
      return out.map(r=>({...r, cached:r.cached||0, reasoning:r.reasoning===undefined?null:r.reasoning, cost:r.cost===undefined?null:r.cost}));
    }
    const rows=normalizeRows(parseCSV(t)); if(!rows.length) throw new Error("No rows with token columns found. Need columns like model, input_tokens, output_tokens");
    return rows;
  }
  function defaultShareFor(model){ const m=String(model).toLowerCase(); for(const k of Object.keys(DEFAULT_SHARE)){ if(k!=="default" && m.includes(k)) return DEFAULT_SHARE[k]; } return DEFAULT_SHARE.default; }
  function clamp(x,a,b){ return Math.max(a,Math.min(b,x)); }
  function analyze(rows, opts){
    opts=opts||{};
    const monthlySpend = num(opts.monthlySpend) || 0;
    const routeType = opts.routeType || "thirdparty";
    let input=0, output=0, cached=0, cacheWrite=0, reasoning=0, reasoningKnownRows=0, cost=0, hasCost=false, requests=0;
    const byModel={};
    for(const r of rows){
      input+=r.input||0; output+=r.output||0; cached+=r.cached||0; cacheWrite+=r.cacheWrite||0; requests+=r.requests||0;
      const rk = r.reasoning!==null && r.reasoning!==undefined; if(rk) reasoning += r.reasoning;
      if(rk) reasoningKnownRows++;
      if(r.cost!==null && r.cost!==undefined && r.cost>0){ cost+=r.cost; hasCost=true; }
      const m=r.model||"unknown"; byModel[m]=byModel[m]||{input:0,output:0,cached:0,reasoning:0,reasoningKnown:false,cost:0}; const b=byModel[m]; b.input+=r.input||0; b.output+=r.output||0; b.cached+=r.cached||0; if(rk){ b.reasoning+=r.reasoning; b.reasoningKnown=true; } if(r.cost) b.cost+=r.cost;
    }
    const rowsN=rows.length;
    const reasoningKnown = reasoningKnownRows===rowsN && rowsN>0;
    let hiddenShare;
    if(reasoningKnown && output>0) hiddenShare = reasoning/output;
    else { let w=0,s=0; for(const [m,b] of Object.entries(byModel)){ s += defaultShareFor(m)*b.output; w+=b.output; } hiddenShare = w>0 ? s/w : DEFAULT_SHARE.default; }
    hiddenShare = clamp(hiddenShare,0,1);
    const spend = (hasCost && cost>0) ? cost : monthlySpend;
    const cacheHitRate = input>0 ? clamp(cached/input,0,1) : 0;
    // Conservative estimated recoverable/savings range; clearly a lead estimate, not a verified figure.
    const lowPct = routeType==="official" ? 0.04 : 0.08;
    const highPct = routeType==="official" ? 0.12 : 0.22;
    let savingsLow = spend * lowPct, savingsHigh = spend * highPct;
    if(spend===0){ savingsLow=0; savingsHigh=0; }
    const leakScore = Math.round(clamp(35*hiddenShare + 25*(input>0?1-cacheHitRate:0.5) + 20*(routeType==="official"?0.3:1) + 20*Math.min(1,(output>0? (rowsN>0?1:0):0)),0,100));
    const actions=[];
    if(hiddenShare>=0.8) actions.push("Price routes on cost per verified answer, not list output-token price: "+Math.round(hiddenShare*100)+"% of completion tokens are hidden reasoning.");
    if(input>0 && cacheHitRate<0.05) actions.push("Only "+(cacheHitRate*100).toFixed(1)+"% of prompt tokens show as cache hits. Ask the provider whether prefix caching applies, and test a repeated long prefix.");
    if(routeType!=="official") actions.push("Run the same model on a second gateway and compare completion tokens, cache fields and latency before renewing.");
    if(hasCost) actions.push("Use the exported cost column for reconciliation; keep per-request usage JSONL so every billed line can be replayed.");
    if(!reasoningKnown) actions.push("Your export omits reasoning_tokens. Request per-call usage records (not just daily totals): the visible completion count understates billed output.");
    return {rows:rowsN, requests, input, output, cached, cacheWrite, reasoning, reasoningKnown, hiddenShare, cacheHitRate, spend, hasCost, monthlySpend: monthlySpend||spend, savingsLow, savingsHigh, leakScore, actions, byModel};
  }
  const api={parseCSV, parseExport, analyze, normalizeRows, defaultShareFor};
  if(typeof module!=="undefined" && module.exports) module.exports=api;
  global.WeighbridgeScanner=api;
})(typeof window!=="undefined"?window:globalThis);
