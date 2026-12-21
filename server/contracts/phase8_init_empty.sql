DO $$
DECLARE t text;
BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname='public' AND tablename LIKE 'tract_%' LOOP
    EXECUTE format('truncate table %I cascade', t);
  END LOOP;
END $$;
