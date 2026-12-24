painter=

logo_color() {
  local apps=io.github.novakr12 config found
  for config in "${XDG_CONFIG_HOME:-$HOME/.config}" "$HOME/.var/app/$apps.SoundscapeDesktop/config" "$HOME/.var/app/$apps.SoundscapeNative/config"; do
    found=$(grep -oE '"icon_accent": *[0-9]+' "$config/$apps.SoundscapeDesktop/config.json" 2>/dev/null | grep -oE '[0-9]+$' || true)
    if [ -n "$found" ]; then break; fi
  done
  echo "${found:-1947988}"
}

can_draw() {
  local sample=⣿
  [ -t 1 ] && [ -z "${NO_COLOR:-}" ] && [ "${#sample}" = 1 ] && [ "${BASH_VERSINFO[0]}" -ge 5 ] || return 1
  case "${TERM:-dumb}" in dumb | linux) return 1 ;; esac
  command -v awk >/dev/null || return 1
  [ "$(tput cols 2>/dev/null || echo 0)" -ge 77 ] && [ "$(tput lines 2>/dev/null || echo 0)" -ge 16 ]
}

frames() {
  LC_ALL=C awk -v part="$1" -v from="$2" -v count="$3" -v accent="$4" -v deep="$5" '
    function clamp(v) { return v < 0 ? 0 : v > 1 ? 1 : v }
    function ease(v) { v = clamp(v); return v * v * (3 - 2 * v) }
    function mix(a, b, k) { return a + (b - a) * k }
    function level(v) { return v < 48 ? 0 : v < 115 ? 1 : int((v - 35) / 40) }
    function paint(r, g, b) {
      if (deep) return "\033[38;2;" int(r + 0.5) ";" int(g + 0.5) ";" int(b + 0.5) "m"
      return "\033[38;5;" (16 + 36 * level(r) + 6 * level(g) + level(b)) "m"
    }
    function light(gap) {
      if (gap < 0) return ease(1 + gap / 4)
      return exp(-gap / 26)
    }
    function trace(   i, x, y, k, d, near, X, Y, spot) {
      for (X = 0; X < cols * 2; X++) for (Y = 0; Y < rows * 4; Y++) {
        x = edge + (X + 0.5) * unit
        y = 52 - (rows * 4 - Y - 0.5) * unit
        near = 99
        for (i = 0; i < 4; i++) {
          k = clamp(((x - px[i]) * dx[i] + (y - py[i]) * dy[i]) / seg[i] ^ 2)
          d = sqrt((x - px[i] - k * dx[i]) ^ 2 + (y - py[i] - k * dy[i]) ^ 2)
          if (d < near) { near = d; spot = start[i] + k * seg[i] }
        }
        d = sqrt((x - px[3]) ^ 2 + (y - py[3]) ^ 2)
        if (d <= ball) spot = start[3]
        else if (near > 2.3 || d < ball + ring) continue
        dot_cell[dots] = int(X / 2) SUBSEP int(Y / 4)
        dot_bit[dots] = bit[int(X % 2) * 4 + Y % 4 + 1]
        dot_spot[dots++] = spot
        cell[int(X / 2), int(Y / 4)] += dot_bit[dots - 1]
        total[int(X / 2), int(Y / 4)] += spot
        filled[int(X / 2), int(Y / 4)]++
      }
    }
    function shade(col, row) {
      return clamp((edge + (col * 2 + 1) * unit - 52 + (rows * 4 - row * 4 - 2) * unit + 37) / 66)
    }
    function scatter(   n, i, spot, side, along, away, turn, ring_of, way_x, way_y, k, d) {
      srand(11)
      for (n = 0; n < sparks; n++) {
        spot = (start[4] - 14) * (n + rand()) / sparks
        if (spot > start[3] - 13) spot += 14
        for (i = 0; i < 3 && spot > start[i + 1]; i++);
        side = rand() < 0.68 ? -1 : 1
        way_x = dx[i] / seg[i]; way_y = dy[i] / seg[i]
        turn = spot - start[i] < seg[i] / 2 ? i : i + 1
        k = 0.5 + (spot - start[turn]) / 14
        if (turn > 0 && turn < 4 && k > 0 && k < 1) {
          way_x = mix(dx[turn - 1] / seg[turn - 1], dx[turn] / seg[turn], k)
          way_y = mix(dy[turn - 1] / seg[turn - 1], dy[turn] / seg[turn], k)
          d = sqrt(way_x ^ 2 + way_y ^ 2); way_x /= d; way_y /= d
          if (rand() < 0.8) side = turn % 2 ? -1 : 1
        }
        born[n] = spot
        life[n] = 50 + 60 * rand()
        from_x[n] = px[i] + dx[i] * (spot - start[i]) / seg[i] - side * 2 * way_y
        from_y[n] = py[i] + dy[i] * (spot - start[i]) / seg[i] + side * 2 * way_x
        along = 3 + 9 * rand(); away = side * (2 + 7 * rand())
        go_x[n] = along * way_x - away * way_y
        go_y[n] = along * way_y + away * way_x
        fall[n] = 4; drag[n] = 4
      }
      for (n = sparks; n < sparks + burst; n++) {
        turn = 6.2831853 * (n + 1.4 * (rand() - 0.5)) / burst
        ring_of = n % 4 == 3 ? 1 : n % 4
        away = 10.0 - 3 * ring_of + 2.6 * (rand() - 0.5)
        born[n] = start[3]
        life[n] = 122 - 10 * ring_of - 25 * rand()
        from_x[n] = px[3] + ball * cos(turn); from_y[n] = py[3] + ball * sin(turn)
        go_x[n] = away * cos(turn); go_y[n] = away * sin(turn)
        fall[n] = 12; drag[n] = 6
      }
    }
    function fly(head, first, settled,   n, age, far, X, Y, at, value, lit) {
      split("", spark); split("", bright); split("", used)
      for (n = 0; n < sparks + burst; n++) {
        age = head - born[n]
        if (age < 0 && !first) age += lap
        age /= life[n]
        if (age < 0 || age >= 1) continue
        far = 1 - (1 - age) ^ drag[n]
        X = int((from_x[n] + go_x[n] * far - edge) / unit)
        Y = int(rows * 4 - (52 - from_y[n] - go_y[n] * far - fall[n] * age ^ 2) / unit)
        if (X < 0 || X >= cols * 2 || Y < 0 || Y >= rows * 4) continue
        at = int(X / 2) SUBSEP int(Y / 4)
        value = (1 - age) ^ 1.4 * (1 - settled)
        lit = bit[int(X % 2) * 4 + Y % 4 + 1]
        if (!((at, lit) in used)) { used[at, lit] = 1; spark[at] += lit }
        if (value > bright[at]) bright[at] = value
      }
    }
    function draw(head, first, settled,   n, row, col, bits, q, gap, glow, white, out, k, last) {
      if (first) {
        split("", cell)
        for (n = 0; n < dots; n++) if (dot_spot[n] <= head) cell[dot_cell[n]] += dot_bit[n]
      }
      fly(head, first, settled)
      out = ""
      for (row = 0; row < rows; row++) {
        out = out "\r"; last = ""
        for (col = 0; col < cols; col++) {
          bits = cell[col, row]
          if (!bits && bright[col, row] < 0.15) { out = out " "; continue }
          q = shade(col, row)
          if (!bits) {
            bits = spark[col, row]
            glow = bright[col, row]
            white = 0.6 * glow ^ 2
          } else {
            gap = head - total[col, row] / filled[col, row]
            glow = light(gap) + light(gap - lap)
            if (!first) glow += light(gap + lap)
            glow = clamp(glow)
            white = 0.8 * glow ^ 4 * (1 - settled)
            glow = mix(mix(0.28, 1, glow), 1, settled)
          }
          k = paint(mix(mix(r0, r1, q) * glow, 255, white), mix(mix(g0, g1, q) * glow, 255, white), mix(mix(b0, b1, q) * glow, 255, white))
          if (k != last) { out = out k; last = k }
          out = out sprintf("\342%c%c", 160 + int(bits / 64), 128 + bits % 64)
        }
        out = out "\033[0m\033[B"
      }
      print out
      fflush()
    }
    BEGIN {
      cols = 32; rows = 12; unit = 53 / 56; edge = 9.5 - 4 * unit; lap = 125; sparks = 160; burst = 48; ball = 3.9; ring = 2
      split("1 2 4 64 8 16 32 128", bit, " ")
      split("12 25 35 51 60", ax, " "); split("49 34.95 44 22 49", ay, " ")
      for (n = 0; n < 5; n++) { px[n] = ax[n + 1]; py[n] = ay[n + 1] }
      for (n = 0; n < 4; n++) {
        dx[n] = px[n + 1] - px[n]; dy[n] = py[n + 1] - py[n]
        seg[n] = sqrt(dx[n] ^ 2 + dy[n] ^ 2); start[n + 1] = start[n] + seg[n]
      }
      r = int(accent / 65536); g = int(accent / 256) % 256; b = accent % 256
      if (accent == 1947988) { r0 = 5; g0 = 184; b0 = 81; r1 = 0; g1 = 255; b1 = 102 }
      else { r0 = r * 0.8; g0 = g * 0.8; b0 = b * 0.8; r1 = mix(r, 255, 0.3); g1 = mix(g, 255, 0.3); b1 = mix(b, 255, 0.3) }
      trace()
      scatter()
      for (n = 0; n < count; n++) draw(lap * (((from + n) / 300) % 1), part == "intro", part == "outro" ? ease((n + 1) / count) : 0)
    }'
}

show() {
  local time status=
  if [ "$SECONDS" != "$second" ] || ! read -r step <"$work/step" || [ "$step" != "$shown" ]; then
    second=$SECONDS shown=$step
    if [ -f "$work/status" ]; then read -r status <"$work/status"; fi
    printf -v time '%d:%02d' $((SECONDS / 60)) $((SECONDS % 60))
    label=$'\r\033[4B\033[35C\033[1mSound'"$tint"$'scape\033[0m\r\033[B\033[35C\033[2m──────────\033[0m'
    label+=$'\r\033[B\033[35C'"$tint"$'Version\033[0m  '"$version"
    label+=$'\r\033[B\033[35C'"$tint"$'Commit\033[0m   '"$commit"
    label+=$'\r\033[B\033[35C'"$tint"$'Step\033[0m     '"$step"$'\033[K'
    label+=$'\r\033[B\033[35C'"$tint"$'Time\033[0m     '"$time"
    if [ -n "$status" ]; then label+=$'\r\033[B\033[35C'"$tint"$'Status\033[0m   '"$status"$'\033[A'; fi
    label+=$'\r\033[9A'
  fi
  printf '\033[?2026h%s\033[12A%s\033[?2026l' "$1" "$label"
  local now=${EPOCHREALTIME/[.,]/}
  if ((due < now - 50000)); then due=$now; fi
  due=$((due + 8333))
  if ((due > now)); then
    printf -v time '0.%06d' $((due - now))
    read -r -t "$time" -u "$never" || true
  fi
}

paint() {
  local color=$1 deep=$2 second=-1 step= shown= label= loop=() at=0 frame due=0 never next tint version commit
  exec {never}<> <(:)
  tint=$'\033[38;2;'"$((color >> 16));$((color >> 8 & 255));$((color & 255))m"
  if [ "$deep" = 0 ]; then tint=$'\033[1m'; fi
  version=$(sed -n 's/^  "version": "\(.*\)",$/\1/p' package.json)
  commit=$(git log -1 --format='%h %s')
  commit=${commit:0:$(($(tput cols) - 45))}
  exec {next}< <(frames loop 0 300 "$color" "$deep")
  while [ ! -e "$work/end" ] && IFS= read -r frame; do show "$frame"; done < <(frames intro 0 300 "$color" "$deep")
  while [ ! -e "$work/end" ] && IFS= read -r frame; do
    loop+=("$frame")
    show "$frame"
  done <&"$next"
  exec {next}<&-
  at=${#loop[@]}
  while [ ! -e "$work/end" ] && kill -0 "$$" 2>/dev/null; do
    show "${loop[at % 300]}"
    at=$((at + 1))
  done
  while IFS= read -r frame; do show "$frame"; done < <(frames outro $((at % 300)) 60 "$color" "$deep")
}

start_logo() {
  local deep=0
  if ! can_draw; then return; fi
  case "${COLORTERM:-}:$TERM" in truecolor:* | 24bit:* | *:alacritty* | *:xterm-kitty | *:*ghostty | *:foot* | *:wezterm) deep=1 ;; esac
  work=$(mktemp -d)
  : >"$work/step"
  SECONDS=0
  printf '\n%.0s' {1..14}
  printf '\033[?25l\033[13A'
  paint "$(logo_color)" "$deep" &
  painter=$!
  exec 3>&1 4>&2 >"$work/log" 2>&1
}

stop_logo() {
  local status=$?
  if [ -z "$painter" ]; then return; fi
  if [ -n "${1:-}" ]; then
    echo "$1" >"$work/status"
    say Done
  fi
  : >"$work/end"
  wait "$painter" 2>/dev/null || true
  painter=
  exec >&3 2>&4
  printf '\033[13B\r\033[0m\033[?25h'
  if [ "$status" != 0 ] && [ "$status" != 130 ]; then tail -n 40 "$work/log"; fi
  rm -rf "$work"
}
trap stop_logo EXIT

say() {
  if [ -n "$painter" ]; then echo "$1" >"$work/step"; else echo "$1"; fi
}
