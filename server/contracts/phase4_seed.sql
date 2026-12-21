DO $$
DECLARE t text;
BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname='public' AND tablename LIKE 'tract_%' LOOP
    EXECUTE format('truncate table %I cascade', t);
  END LOOP;
END $$;

insert into tract_users (id, workspace, name, handle, password, avatar, bio, role, discoverable, preferences, last_seen) values
('11111111-1111-4111-8111-111111111111','tract-main','Алиса','alice','8135f346771391c43db63e5c7ed21981:ec08e5d62995a0c33e298289d468c967ed6e7c916b8582179c5e43eff5810542e50fc2929cc11679ed62faff54819a36f167dfbb41f323e3b074c7cf41013d62','','','user',true,'{}', now()),
('22222222-2222-4222-8222-222222222222','tract-main','Боб','bob','cb959bda3e422336fb360ca4cbb17cb3:55ccd90c2f81d7f4cebb994e73714ef9cacc2aa00278f59fe8594bea9a2df4f4c6f8afeb63509cd5b6da1527eb2b4977764c6aabdc7e169ee7204fc6e6470b85','','','user',true,'{}', now()),
('33333333-3333-4333-8333-333333333333','tract-main','Кэрол','carol','6ecdd336910d8a3e8dd5d553bb08e1b5:1fbe0655e2581c524640900c4ada86ddb5091e4ab3beacf86111c0aab5e022b58d4cc6848ecd4010c188feb392e1077b02e423578b6f89b014e2ad2fecaf9050','','','user',true,'{}', now());

insert into tract_chats (id, name, kind, avatar, description, owner) values
('a1111111-1111-4111-8111-111111111111','Saved Messages','saved','','','11111111-1111-4111-8111-111111111111'),
('b1111111-1111-4111-8111-111111111111','Saved Messages','saved','','','22222222-2222-4222-8222-222222222222'),
('c1111111-1111-4111-8111-111111111111','Saved Messages','saved','','','33333333-3333-4333-8333-333333333333'),
('cccccccc-cccc-4ccc-8ccc-cccccccccccc','Новости','channel','group:channel','Официальный тестовый канал','11111111-1111-4111-8111-111111111111');

insert into tract_members (chat_id, user_id) values
('a1111111-1111-4111-8111-111111111111','11111111-1111-4111-8111-111111111111'),
('b1111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222222'),
('c1111111-1111-4111-8111-111111111111','33333333-3333-4333-8333-333333333333'),
('cccccccc-cccc-4ccc-8ccc-cccccccccccc','11111111-1111-4111-8111-111111111111'),
('cccccccc-cccc-4ccc-8ccc-cccccccccccc','33333333-3333-4333-8333-333333333333');

insert into tract_messages (id, chat_id, sender_id, text, type) values
('dddddddd-dddd-4ddd-8ddd-dddddddddddd','cccccccc-cccc-4ccc-8ccc-cccccccccccc','11111111-1111-4111-8111-111111111111','# Заголовок
Пост канала','text');

insert into tract_message_views (message_id, user_id) values
('dddddddd-dddd-4ddd-8ddd-dddddddddddd','11111111-1111-4111-8111-111111111111');
