import React from 'react';
import {entryVoiceBindings,entryVoiceCards} from '../../core/voiceBinding.js';
import {mediaSource} from '../../core/generationReferences.js';
export default function VoiceBindingSummary({snapshot,entry,decision}){
 const cards=entryVoiceCards(snapshot,entry);if(!cards.length)return null;
 const selected=entryVoiceBindings(snapshot,entry,decision?.speakers);
 return <section className="voice-binding-summary"><h3>对白音色 · {selected.length}</h3>{selected.length?selected.map(row=>{
  const card=cards.find(c=>c.uid===row.voiceUid);
  return <details key={row.voiceUid}><summary>{card.name} · {row.pendingAudio?'已关联人物，待生成并采用音色':'已关联音色'}</summary><p>{row.evidence}</p>{!row.pendingAudio&&<audio controls preload="none" src={mediaSource(card.reference)} style={{maxWidth:'100%'}}/>}</details>;
 }):<p>{Array.isArray(decision?.speakers)?'本条没有已关联的讲话音色。':'待核对本条讲话人物。'}</p>}</section>;
}
