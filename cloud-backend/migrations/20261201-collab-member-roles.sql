update collab_members m
set role = case when m.user_id=p.owner_id then 'producer' else 'collaborator' end
from collab_projects p
where p.id=m.project_id
  and position('[DIRECTOR_PROJECT]' in coalesce(p.genre,''))=0
  and m.role is distinct from case when m.user_id=p.owner_id then 'producer' else 'collaborator' end;
