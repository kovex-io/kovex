SET SESSION cte_max_recursion_depth = 10000;

INSERT INTO users (id, name, email, created_at)
WITH RECURSIVE sequence (n) AS (
  SELECT 1
  UNION ALL
  SELECT n + 1 FROM sequence WHERE n < 10000
)
SELECT n, CONCAT('user-', n), CONCAT('user-', n, '@example.test'), '2026-01-01 00:00:00'
FROM sequence;
