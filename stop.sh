#!/usr/bin/env bash
PORT=8080
PIDS=$(lsof -ti tcp:$PORT)
if [ -n "$PIDS" ]; then
  echo "Stopping process(es) on port $PORT: $PIDS"
  kill $PIDS
else
  echo "Nothing running on port $PORT"
fi
