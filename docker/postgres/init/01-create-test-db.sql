-- Runs once when the Docker volume is first created (PULSE-103).
-- pulseops_dev is created by POSTGRES_DB; tests use a separate *_test database.
CREATE DATABASE pulseops_test;
