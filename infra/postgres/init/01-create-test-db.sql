-- Second database for automated tests, so tests never touch development data.
CREATE DATABASE voh_global_storage_test;

\connect voh_global_storage
CREATE EXTENSION IF NOT EXISTS pg_trgm;

\connect voh_global_storage_test
CREATE EXTENSION IF NOT EXISTS pg_trgm;
