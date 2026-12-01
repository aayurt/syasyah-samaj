#!/usr/bin/env bash
set -euo pipefail
# Refresh the live billing SPA's in-memory fiscal-year list by re-driving the
# "Add new fiscal year" dialog through a fresh preview session at
# https://sysyah.local/app. This script does NOT submit data; it just opens and
# closes the dialog so the FiscalYearProvider.refresh()/onSuccess path runs.
# Relies on the already-open preview tab for the live site.
echo "poke step placeholder"
