DO $$
DECLARE t text;
BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname='public' AND tablename LIKE 'tract_%' LOOP
    EXECUTE format('truncate table %I cascade', t);
  END LOOP;
END $$;

-- password123 for both accounts; @611 owns the seeded official channel.
insert into tract_users (id, workspace, name, handle, password, avatar, bio, role, discoverable, preferences, last_seen) values
('00000000-0000-4000-8000-000000000611','tract-main','Суперюзер','611','8135f346771391c43db63e5c7ed21981:ec08e5d62995a0c33e298289d468c967ed6e7c916b8582179c5e43eff5810542e50fc2929cc11679ed62faff54819a36f167dfbb41f323e3b074c7cf41013d62','','','admin',true,'{}', now()),
('11111111-1111-4111-8111-111111111111','tract-main','Алиса','alice','8135f346771391c43db63e5c7ed21981:ec08e5d62995a0c33e298289d468c967ed6e7c916b8582179c5e43eff5810542e50fc2929cc11679ed62faff54819a36f167dfbb41f323e3b074c7cf41013d62','','','user',true,'{}', now()),
('33333333-3333-4333-8333-333333333333','tract-main','Кэрол','carol','6ecdd336910d8a3e8dd5d553bb08e1b5:1fbe0655e2581c524640900c4ada86ddb5091e4ab3beacf86111c0aab5e022b58d4cc6848ecd4010c188feb392e1077b02e423578b6f89b014e2ad2fecaf9050','','','user',true,'{}', now());
