const EDITING_ROLES=Object.freeze(['producer','collaborator','artist_collaborator']);
const prefix='[xz-edit:';
const editingMediaTag=(promptVersion,editVersion,entry)=>prefix+Buffer.from(JSON.stringify([promptVersion,editVersion,entry])).toString('base64url')+']';
const isEditingMedia=note=>String(note||'').startsWith(prefix);
function editingMediaIdentity(note){
 const value=/^\[xz-edit:([\w-]{1,550})\]/.exec(String(note||''))?.[1];
 if(!value)return null;
 try{
  const row=JSON.parse(Buffer.from(value,'base64url').toString());
  if(!Array.isArray(row)||row.length!==3)return null;
  const [promptVersion,editVersion,entry]=row;
  if(!/^(?:legacy|edition:[\w:-]{1,180})$/.test(promptVersion)||
   !/^(?:episodes|highlights|platform:(?:30|45)|custom:[a-f0-9-]{36})$/.test(editVersion)||
   !/^(?:episode:[1-9]\d{0,4}|entry:[a-f0-9-]{36}|part:[1-9]\d{0,5})$/.test(entry))return null;
  return row;
 }catch{return null;}
}
module.exports={EDITING_ROLES,editingMediaTag,editingMediaIdentity,isEditingMedia};
