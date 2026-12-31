DO $$BEGIN
 IF (SELECT count(*) FROM pg_temp.order1063_old s JOIN pg_proc p ON p.oid=s.routine AND p.prosecdef
    AND p.proowner=s.proowner AND p.proacl IS NOT DISTINCT FROM s.proacl AND p.proconfig IS NOT DISTINCT FROM s.proconfig
    AND p.prorettype=s.prorettype AND encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')=s.want)<>7
 THEN RAISE EXCEPTION 'order1063_prosrc_or_acl_mismatch'; END IF;
END $$;
