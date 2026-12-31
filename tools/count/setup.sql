CREATE TABLE IF NOT EXISTS visits (visit TEXT PRIMARY KEY, day TEXT NOT NULL, minutes INTEGER NOT NULL, country TEXT NOT NULL, place TEXT NOT NULL, build TEXT NOT NULL) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS visits_day ON visits (day);
CREATE VIEW IF NOT EXISTS by_day AS SELECT day, COUNT(*) AS visits, SUM(minutes) AS minutes, SUM(minutes >= 5) AS over_5_min, SUM(minutes >= 30) AS over_30_min, MAX(minutes) AS longest, SUM(place = 'snowglow.foo') AS at_foo, SUM(place = 'itch.io') AS at_itch, GROUP_CONCAT(DISTINCT country) AS countries FROM visits GROUP BY day ORDER BY day DESC;
