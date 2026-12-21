DO $$
DECLARE t text;
BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname='public' AND tablename LIKE 'tract_%' LOOP
    EXECUTE format('truncate table %I cascade', t);
  END LOOP;
END $$;

-- password123 for all four accounts
insert into tract_users (id, workspace, name, handle, password, avatar, bio, role, discoverable, preferences, last_seen) values
('00000000-0000-4000-8000-000000000611','tract-main','Суперюзер','611','8135f346771391c43db63e5c7ed21981:ec08e5d62995a0c33e298289d468c967ed6e7c916b8582179c5e43eff5810542e50fc2929cc11679ed62faff54819a36f167dfbb41f323e3b074c7cf41013d62','','','admin',true,'{}', now()),
('11111111-1111-4111-8111-111111111111','tract-main','Алиса','alice','8135f346771391c43db63e5c7ed21981:ec08e5d62995a0c33e298289d468c967ed6e7c916b8582179c5e43eff5810542e50fc2929cc11679ed62faff54819a36f167dfbb41f323e3b074c7cf41013d62','/api/avatar/11111111-1111-4111-8111-111111111111?v=abc123','','user',true,'{}', now()),
('22222222-2222-4222-8222-222222222222','tract-main','Боб','bob','cb959bda3e422336fb360ca4cbb17cb3:55ccd90c2f81d7f4cebb994e73714ef9cacc2aa00278f59fe8594be9a9a2df4f4c6f8afeb63509cd5b6da1527eb2b4977764c6aabdc7e169ee7204fc6e6470b85','','','user',true,'{}', now()),
('33333333-3333-4333-8333-333333333333','tract-main','Кэрол','carol','6ecdd336910d8a3e8dd5d553bb08e1b5:1fbe0655e2581c524640900c4ada86ddb5091e4ab3beacf86111c0aab5e022b58d4cc6848ecd4010c188feb392e1077b02e423578b6f89b014e2ad2fecaf9050','','','user',true,'{}', now());

insert into tract_avatars (user_id, mime, etag, data) values
('11111111-1111-4111-8111-111111111111','image/png','abc123','\x89504e470d0a1a0a'::bytea),
('33333333-3333-4333-8333-333333333333','image/png','carol1','\x89504e470d0a1a0a'::bytea);

insert into tract_chats (id, name, kind, avatar, description, owner) values
('a1111111-1111-4111-8111-111111111111','Saved Messages','saved','group:saved','','11111111-1111-4111-8111-111111111111'),
('f1111111-1111-4111-8111-111111111111','Чат с Бобом','direct','','','11111111-1111-4111-8111-111111111111');

insert into tract_members (chat_id, user_id) values
('a1111111-1111-4111-8111-111111111111','11111111-1111-4111-8111-111111111111'),
('f1111111-1111-4111-8111-111111111111','11111111-1111-4111-8111-111111111111'),
('f1111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222222');

insert into tract_messages (id, chat_id, sender_id, text, type, media, file_name, expires_at) values
('e0000000-0000-4000-8000-000000000001','f1111111-1111-4111-8111-111111111111','11111111-1111-4111-8111-111111111111','','photo','data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==',null,null),
('e0000000-0000-4000-8000-000000000002','f1111111-1111-4111-8111-111111111111','11111111-1111-4111-8111-111111111111','','file','data:text/plain;base64,0J/RgNC40LLQtdGCINC80LjRgA==','note.txt',null),
('e0000000-0000-4000-8000-000000000003','f1111111-1111-4111-8111-111111111111','11111111-1111-4111-8111-111111111111','','voice','data:audio/mpeg;base64,SUQzBAAAAAAAI1RTU0UAAAAPAAADTGF2Zg==',null,null),
('e0000000-0000-4000-8000-000000000004','f1111111-1111-4111-8111-111111111111','11111111-1111-4111-8111-111111111111','','photo','data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==',null,now() - interval '1 hour'),
('e0000000-0000-4000-8000-000000000005','f1111111-1111-4111-8111-111111111111','11111111-1111-4111-8111-111111111111','','file','/api/media/e0000000-0000-4000-8000-000000000005','old.bin',null),
('e0000000-0000-4000-8000-000000000006','a1111111-1111-4111-8111-111111111111','11111111-1111-4111-8111-111111111111','','photo','data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==',null,null);
