#!/bin/bash
set -euo pipefail
[[ "$TART_NO_AUTO_PRUNE" = 1 ]] || exit 1
echo "$1" >> "$HOME/calls"
case "$1" in
  get)
    [[ ( "$2" = screen-reader-lab-template || "$2" = screen-reader-lab-local-template ) && -e "$HOME/$2" ]]
    ;;
  clone)
    [[ "$2" =~ ^ghcr.io/cirruslabs/macos-tahoe-base@sha256:[0-9a-f]{64}$ ]] || exit 1
    [[ "$3" = screen-reader-lab-build-* ]] || exit 1
    mkdir "$HOME/$3"
    ;;
  run)
    [[ $# = 4 && "$2" = --no-clipboard && "$3" = --no-audio ]] || exit 1
    touch "$HOME/$4/running"
    for _ in {1..500}; do
      if [[ -e "$HOME/$4/stopped" ]]; then exit 0; fi
      sleep 0.02
    done
    exit 1
    ;;
  stop)
    touch "$HOME/$2/stopped"
    ;;
  rename)
    [[ -f "$HOME/$2/stopped" && -f "$HOME/$2/verified" && ! -e "$HOME/$3" ]] || exit 1
    mv "$HOME/$2" "$HOME/$3"
    ;;
  exec)
    shift
    if [[ "$1" = -i ]]; then shift; fi
    guest="$HOME/$1"
    shift
    case "$1" in
      /usr/bin/stat)
        [[ "$*" = "/usr/bin/stat -f %Su /dev/console" ]] || exit 1
        for _ in {1..100}; do
          if [[ -e "$guest/running" ]]; then echo admin; exit 0; fi
          sleep 0.01
        done
        exit 1
        ;;
      /usr/bin/mktemp)
        echo /tmp/screen-reader-lab.fixture
        ;;
      /bin/sh)
        [[ "$2" = -c && "$3" = "cat >> \"\$1\"" && "$4" = append && "$5" = /tmp/screen-reader-lab.fixture ]] || exit 1
        /bin/sh -c "$3" append "$guest/upload"
        ;;
      /bin/bash)
        [[ "$2" = -c && "$4" = install && "$5" = /tmp/screen-reader-lab.fixture ]] || exit 1
        [[ "$(shasum -a 256 < "$guest/upload" | cut -d ' ' -f1)" = "$6" ]] || exit 1
        printf '%s\n' "$3" > "$guest/install.sh"
        printf %s "$7" > "$guest/install-mode"
        tar -xzf - -C "$guest"
        ;;
      /usr/local/bin/screen-reader-lab)
        [[ $# = 2 && "$2" = verify && ! -e "$HOME/fail-check" ]] || exit 1
        touch "$guest/verified"
        ;;
      *) exit 2 ;;
    esac
    ;;
  *) exit 2 ;;
esac
