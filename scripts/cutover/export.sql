-- One MVCC snapshot. The historical session table is deliberately excluded.
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL TIME ZONE 'UTC';
SET LOCAL DateStyle TO 'ISO, YMD';
SELECT json_build_object(
  'user', (SELECT coalesce(json_agg(u), '[]') FROM public."user" u),
  'account', (SELECT coalesce(json_agg(a), '[]') FROM public.account a),
  'verification', (SELECT coalesce(json_agg(v), '[]') FROM public.verification v),
  'star', (SELECT coalesce(json_agg(s), '[]') FROM public.star s),
  'user_tag', (SELECT coalesce(json_agg(t), '[]') FROM public.user_tag t),
  'star_tag', (SELECT coalesce(json_agg(st), '[]') FROM public.star_tag st)
);
COMMIT;
