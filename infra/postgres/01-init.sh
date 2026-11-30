#!/bin/sh
# Runs once on an empty Postgres data volume, before the schema.
set -e

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<-EOSQL
  CREATE SCHEMA IF NOT EXISTS app;

  DO \$\$
  BEGIN
    IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'app') THEN
      CREATE ROLE app LOGIN PASSWORD '${APP_DB_PASSWORD}';
    ELSE
      ALTER ROLE app WITH LOGIN PASSWORD '${APP_DB_PASSWORD}';
    END IF;
  END
  \$\$;

  GRANT USAGE, CREATE ON SCHEMA app TO app;
  SELECT format('GRANT CREATE ON DATABASE %I TO app', current_database())
  \gexec
  ALTER DEFAULT PRIVILEGES IN SCHEMA app GRANT ALL ON TABLES TO app;
  ALTER DEFAULT PRIVILEGES IN SCHEMA app GRANT ALL ON SEQUENCES TO app;
EOSQL

echo "app role + schema ready"
