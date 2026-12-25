// Exploratory assistant title screen. Indexes refer only to the frozen sleep fixture.
import fs from 'node:fs'
const ps=JSON.parse(fs.readFileSync('fixtures/demos/sleep-academic.json')).publications
const ranked=[...ps].sort((a,b)=>b.relevance.score-a.relevance.score)
const codes={0:'R',1:'R',2:'R',3:'R',4:'R',5:'R',9:'R',18:'R',27:'R',36:'A',45:'R',54:'P',63:'S',72:'P',81:'P',90:'S',99:'P',108:'S',117:'I',118:'I',119:'I',120:'I',121:'I'}
for(const [i,label] of Object.entries(codes)){
 const p=ranked[i]
 console.log(+i+1,label,p.providerIds[0],p.relevance.score,p.title)
}
for(const subset of [true,false]){
 const items=Object.entries(codes).filter(([i])=>ranked[i].relevance.isPotentiallyRelevant===subset)
 console.log(subset,items.length,items.filter(([,c])=>c==='R').length)
}
