"use client";

import { useState } from "react";
import { BookOpenCheck, ArrowDown } from "lucide-react";
import type {AnalysisResult,Publication} from "@/lib/types";
import { SearchRepair } from "./SearchRepair";
import type { AuditAction } from "@/lib/analysis/follow-up";
import {stressReport} from "@/lib/analysis/stress";

export const exampleReferences = "W7161540182\nW4363678534\n10.29408/jel.v11i4.32075";
const colors={Left:"bg-amber-100 text-amber-900",Stayed:"bg-blue-100 text-blue-900",Entered:"bg-emerald-100 text-emerald-900",Neither:"bg-slate-100 text-slate-700"};

export function ReferenceCheck({data,input,setInput,open,compare,history,append,guided,downloadAudit}:{
  history: AuditAction[];
  append: (entry: AuditAction) => void;
  guided: boolean;
  downloadAudit: () => void;
  data:AnalysisResult;input:string;setInput:(s:string)=>void;open:(p:Publication)=>void;compare:(id:string)=>void;
}) {
  const [selected,setSelected]=useState("");
  const report=stressReport(data,input);
  const edit=report.comparisons.find(c=>c.id===selected)??report.comparisons[0];
  return <section id="known-paper-check" className="scroll-mt-20 rounded-2xl border border-blue-200 bg-white shadow-sm" aria-label="Known paper check">
    <div className="flex flex-wrap items-center justify-between gap-2 p-4">
      <h2 className="flex items-center gap-2 font-semibold text-slate-900"><BookOpenCheck className="h-5 w-5 text-blue-700"/>Known paper check</h2>
      {data.demoSlug==="sleep-academic"&&<button type="button" onClick={()=>{setInput(exampleReferences);setSelected("")}} className="rounded-lg bg-blue-50 px-3 py-2 text-xs font-semibold text-blue-800">Try three example papers</button>}
    </div>
    {guided && <p className="border-t border-blue-100 bg-slate-50 px-4 py-2 text-sm text-slate-700">
      Saved OpenAlex demonstration. Three example papers show what happens when you replace “academic performance” with “academic achievement”.
    </p>}
    <div className="grid gap-5 border-t border-blue-100 p-4 lg:grid-cols-[260px_minmax(0,1fr)]">
      <div className="order-2 lg:order-0">
        <label htmlFor="refs" className="text-sm font-medium">DOI or OpenAlex work ID per line</label>
        <textarea id="refs" value={input} maxLength={2000} rows={4} placeholder={"W4363678534\n10.5281/zenodo.20265134"} onChange={e=>setInput(e.target.value)} className="mt-2 w-full rounded-lg border border-slate-300 p-2 font-mono text-xs"/>
        <p className="text-xs leading-relaxed text-slate-600">Use one ID per paper. Checked in your browser against stored results. Included in JSON only, not in saved configurations.</p>
        {report.invalid.length>0&&<p role="alert" className="text-sm text-red-700">{report.invalid.length} invalid line(s) ignored. Use W numbers or DOIs.</p>}
      </div>
      <div className="min-w-0">
        <p className="text-xs font-semibold text-slate-500">Original · top {data.researchQuery.resultsPerQuery} requested per search</p>
        <p className="my-1 break-words text-sm font-medium">{report.baseline}</p>
        {!edit ? <p>No completed variation to compare. Try another query.</p>:<>
        <label className="block text-xs font-semibold text-slate-500">Compare with
          <select aria-label="Known paper comparison" value={edit.id} onChange={e=>setSelected(e.target.value)} className="my-1 block w-full rounded-lg border border-slate-300 bg-white p-2 text-sm text-slate-900">
            {report.comparisons.map(c=><option key={c.id} value={c.id}>{c.label}{c.lost?" · ID left results":""}</option>)}
          </select>
        </label>
        <p className="break-words text-sm font-medium text-blue-800">{edit.query}</p>
        <p className="my-2 flex flex-wrap gap-2 break-words text-xs font-semibold">
          {edit.removed.map(w=><span key={"removed"+w} className="max-w-full rounded bg-amber-50 px-2 py-1 text-amber-900">− {w}</span>)}
          {edit.added.map(w=><span key={"added"+w} className="max-w-full rounded bg-emerald-50 px-2 py-1 text-emerald-900">+ {w}</span>)}
          {!edit.removed.length&&!edit.added.length&&"Compare word order, punctuation and grouping."}
        </p>

        {edit.incomplete&&<p className="text-xs text-amber-800">Incomplete historical ranks. Some IDs cannot be matched.</p>}
        {report.ids.length>0&&<div aria-live="polite">
          <div className="mt-3 flex flex-wrap gap-2">
            {(["Left","Stayed","Entered","Neither"] as const).map(s=><span key={s} className={"rounded-md px-2 py-1 text-xs font-semibold "+colors[s]}>{edit.checks.filter(c=>c.status===s).length} {s}</span>)}
          </div>
          {edit.checks.map(c=>{
            const work=c.before[0]?.work??c.after[0]?.work;
            const paper=data.publications.find(p=>p.providerIds.includes(work));
            return <div key={c.id} className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2 text-xs">
              <div className="min-w-0 flex-1 break-words">
                {paper&&<button className="block text-left font-medium text-blue-800 hover:underline" onClick={()=>open(paper)}>{paper.title}</button>}
                <span className="text-slate-500">{c.id}</span>
              </div>
              <span className="tabular-nums">Rank {c.before[0]?.rank??"—"} → {c.after[0]?.rank??"—"}</span>
              <span className={"rounded px-2 py-1 "+colors[c.status]}>{c.status}</span>
            </div>
          })}

        </div>}
        <button className="mt-3 inline-flex items-center gap-1 text-sm font-semibold text-blue-700" onClick={()=>compare(edit.id)}>Compare on map <ArrowDown size={15}/></button>
        <SearchRepair key={edit.id} data={data} edit={edit} ids={report.ids} history={history} append={append}/>
        </>}
        <p className="mt-2 text-xs leading-relaxed text-slate-600">{report.limitation}</p>
        <button type="button" onClick={downloadAudit} className="mt-2 min-h-9 text-sm font-semibold text-blue-900 underline">Download audit JSON</button>
      </div>
    </div>
  </section>
}
