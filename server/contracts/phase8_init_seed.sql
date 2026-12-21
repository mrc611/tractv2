DO $$
DECLARE t text;
BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname='public' AND tablename LIKE 'tract_%' LOOP
    EXECUTE format('truncate table %I cascade', t);
  END LOOP;
END $$;

-- Legacy secret-relay table that initialize must drop.
create table if not exists tract_secret_relay (id text primary key);

insert into tract_users (id, workspace, name, handle, password, avatar, bio, role, demo, discoverable, preferences, last_seen) values
-- demo profile: must be removed together with its chats
('d0000000-0000-4000-8000-00000000000d','demo-ws','Демо','demo','','','','user',true,true,'{}', now()),
-- inline base64 avatar: must move to tract_avatars
('a0000000-0000-4000-8000-00000000000a','old-ws','Анна','anna','','data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==','','user',false,true,'{}', now()),
-- bundled sample avatar path: must be cleared
('b0000000-0000-4000-8000-00000000000b','old-ws','Борис','boris','','/media/max.jpg','','user',false,true,'{}', now()),
-- broken data url: must be cleared, not stored
('c0000000-0000-4000-8000-00000000000c','old-ws','Света','sveta','','data:image/gif;base64,AAAA','','user',false,true,'{}', now()),
-- already has a saved chat
('e0000000-0000-4000-8000-00000000000e','old-ws','Егор','egor','','','','user',false,true,'{}', now());

insert into tract_chats (id, name, kind, avatar, description, owner) values
('f0000000-0000-4000-8000-000000000001','Демо-чат','group','','','d0000000-0000-4000-8000-00000000000d'),
('f0000000-0000-4000-8000-000000000002','Демо-сохранённое','saved','group:saved','','d0000000-0000-4000-8000-00000000000d'),
('f0000000-0000-4000-8000-000000000003','Секретный','secret','','','a0000000-0000-4000-8000-00000000000a'),
('f0000000-0000-4000-8000-000000000004','Избранное Егора','saved','group:saved','','e0000000-0000-4000-8000-00000000000e');

insert into tract_members (chat_id, user_id) values
('f0000000-0000-4000-8000-000000000001','d0000000-0000-4000-8000-00000000000d'),
('f0000000-0000-4000-8000-000000000001','a0000000-0000-4000-8000-00000000000a'),
('f0000000-0000-4000-8000-000000000002','d0000000-0000-4000-8000-00000000000d'),
('f0000000-0000-4000-8000-000000000003','a0000000-0000-4000-8000-00000000000a'),
('f0000000-0000-4000-8000-000000000003','b0000000-0000-4000-8000-00000000000b'),
('f0000000-0000-4000-8000-000000000004','e0000000-0000-4000-8000-00000000000e');
