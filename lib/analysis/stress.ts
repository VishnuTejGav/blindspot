import type {AnalysisResult, RetrievalSnapshot} from "../types";

export function parseReferences(input: string) {
  const values = new Set<string>();
  const invalid: string[] = [];
  for (const line of input.split(/\r?\n/)) {
    const token = line.trim().replace(/^(?:https?:\/\/(?:(?:dx\.)?doi\.org|openalex\.org)\/|doi:\s*)/i, "");
    if (!token) {
      if (line.trim()) invalid.push(line);
      continue;
    }
    if (/^W\d+$/i.test(token)) values.add(token.toUpperCase());
    else if (/^10\.\d{4,9}\/\S+$/i.test(token)) values.add(token.toLowerCase());
    else invalid.push(line);
  }
  return {ids:[...values],invalid};
}

type Hit = {rank:number; work:string; doi:string|null};
export function ranking(data:AnalysisResult, s:RetrievalSnapshot):Hit[] {
  if (s.rankedIds) return s.rankedIds;
  // Old snapshots only retained canonical provenance. Avoid assigning an alias
  // to a rank without an unambiguous work identifier.
  return data.publications.flatMap(p => p.provenance.flatMap(v => {
    if (v.mutationId!==s.mutationId) return [];
    const work = v.providerId ?? (p.providerIds.length===1 ? p.providerIds[0] : null);
    return work ? [{work,doi:p.providerIds.length===1?p.doi:null,rank:v.rank}] : [];
  }));
}
function matches(rows:Hit[],id:string) {
  return rows.filter(r=>r.work.toUpperCase()===id || r.doi?.toLowerCase()===id).sort((a,b)=>a.rank-b.rank);
}
export function compareReferences(ids:string[],baseline:Hit[],variant:Hit[]) {
  return ids.map(id=>{
    const before=matches(baseline,id), after=matches(variant,id);
    const status: "Stayed"|"Left"|"Entered"|"Neither"=before.length ? (after.length?"Stayed":"Left") : (after.length?"Entered":"Neither");
    return {id,before,after,status} as const;
  });
}
export function stressReport(data:AnalysisResult,input:string) {
  const {ids,invalid}=parseReferences(input);
  const successful=data.snapshots.filter(s=>s.status==="ok"||s.status==="cached");
  const base=successful.find(s=>s.mutationId==="mut_baseline");
  const first=base?ranking(data,base):[];
  const comparisons=successful.filter(s=>base && s!==base).map(s=>{
    const mutation=data.mutations.find(m=>m.id===s.mutationId);
    const rows=ranking(data,s);
    const checks=compareReferences(ids,first,rows);
    const tokens=(text:string)=>[...new Set(text.match(/"[^"]+"|[()]|[^\s()"]+/g)??[])];
    const original=tokens(base!.executedQuery), edited=tokens(s.executedQuery);
    const lost=checks.some(c=>c.status==="Left");
    return {id:s.mutationId,query:s.executedQuery,label:mutation?.shortLabel??s.executedQuery,
      removed:original.filter(t=>!edited.includes(t)),added:edited.filter(t=>!original.includes(t)),
      scopeReview:mutation?.changesScope,explanation:mutation?.explanation,
      incomplete:first.length!==base!.returnedCount||rows.length!==s.returnedCount,
      checks,lost,advice:lost?"Keep the original search alongside this edit. Check the missing identifier and try a less restrictive query.":
      checks.some(c=>c.status==="Stayed")?"Review the papers that stayed. Check other known papers before adopting this change.":
      "No supplied identifier matched the baseline. Verify indexing and versions, then try a broader search."};
  });
  return {ids,invalid,baseline:base?.executedQuery,comparisons,
    limitation:"Exact identifier matches in recorded top results only. Aliases can describe the same paper. A change may reflect ranking, scope, indexing or metadata. It cannot establish cause, recall or search quality."};
}
