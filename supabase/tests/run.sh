#!/bin/bash
# Rebuilds the local test DB and runs the end-to-end test.
cd "$(dirname "$0")/.."
D=/home/pgtest/pgdata
su pgtest -c "/usr/lib/postgresql/16/bin/pg_ctl -D $D status >/dev/null || /usr/lib/postgresql/16/bin/pg_ctl -D $D -o '-k /tmp -p 5433' -l $D/log.txt start -w >/dev/null"
P="psql -h /tmp -p 5433 -U postgres -v ON_ERROR_STOP=1 -q"
$P -c "drop database if exists sb" -c "create database sb" 2>/dev/null
for f in tests/00_supabase_stub.sql migrations/*.sql; do $P -d sb -f $f >/dev/null 2>/tmp/err.txt || { echo "FAIL $f"; grep -v NOTICE /tmp/err.txt; exit 1; }; done
$P -d sb -f tests/01_end_to_end.sql 2>&1 | grep -v '^t$\|^$\|^{' 
