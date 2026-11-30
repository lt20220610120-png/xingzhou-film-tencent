const STORED_COLLAB_ROLES=Object.freeze(['producer','artist','collaborator','artist_collaborator']);
const COLLAB_MEMBER='collaborator';
// 2.8.217 needs this wire value to open both art and storyboard pages.
const COMPAT_MEMBER='artist_collaborator';
const owns=(project,account)=>Boolean(account)&&String(project?.owner_id||'')===String(account);
const roleFor=(project,account,memberRole)=>owns(project,account)?'producer':STORED_COLLAB_ROLES.includes(memberRole)?COMPAT_MEMBER:null;
const memberView=(member,owner)=>({...member,role:owns({owner_id:owner},member.user_id)?'producer':COMPAT_MEMBER});
module.exports={STORED_COLLAB_ROLES,COLLAB_MEMBER,COMPAT_MEMBER,owns,roleFor,memberView};
