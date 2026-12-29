-- Run only against synthetic legacy fixtures in the isolated pilot D1.
-- Deliberately project neither credentials nor unverified repository metadata.
WITH unambiguous AS (
  SELECT user_id, account_id
  FROM account
  WHERE provider_id = 'github'
  GROUP BY user_id
  HAVING count(*) = 1
), assignments AS (
  SELECT s.user_id, s.github_repo_id, json_group_array(t.name) AS labels
  FROM star AS s
  JOIN star_tag AS link ON link.star_id = s.id AND link.user_id = s.user_id
  JOIN user_tag AS t ON t.id = link.tag_id AND t.user_id = s.user_id
  GROUP BY s.user_id, s.github_repo_id
)
INSERT INTO owner (githubId, localId, client, tags)
SELECT CAST(account_id AS INTEGER), user_id, ?,
  (SELECT json_group_object(github_repo_id, json(labels))
   FROM assignments WHERE assignments.user_id = unambiguous.user_id)
FROM unambiguous
WHERE CAST(CAST(account_id AS INTEGER) AS TEXT) = account_id
  AND CAST(account_id AS INTEGER) BETWEEN 1 AND 9007199254740991
