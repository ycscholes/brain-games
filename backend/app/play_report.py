"""Read-only game analytics. Run with python -m app.play_report --help."""
from __future__ import annotations

import argparse
import csv
from collections import Counter
from datetime import date, datetime, time, timedelta, timezone
from pathlib import Path
from itertools import groupby
import sys

from sqlalchemy import create_engine, select

from app.models import PlayObservation
from app.play_observations import GAMES
from app.settings import get_settings

CHINA = timezone(timedelta(hours=8))
DAY = 86_400_000
RETRY = 600_000
METRICS = ("首局完成", "失败后重玩", "次日复玩", "七日内跨日复玩", "退出后重玩")


def midnight(d: date) -> int:
    return int(datetime.combine(d, time.min, CHINA).timestamp() * 1000)


def calendar_day(ms: int) -> int:
    return (ms + 8 * 3600000) // DAY


def summarize(rows, start: int, until: int, now: int):
    """Rows must be ordered by owner, game and start. Never filter away prior history."""
    totals = {game: Counter() for game in GAMES}
    for (_, game), group in groupby(rows, key=lambda r: (r.user_id, r.game_id)):
        if game not in totals:
            continue
        stats = totals[game]
        plays = [p for p in group if p.started_ms <= now]
        if not plays:
            continue
        first = plays[0]
        if start <= first.started_ms < until:
            stats["first"] += 1
            if first.started_ms + DAY <= now:
                stats["首局完成"] += 1
                if first.state in ("completed", "failed") and first.ended_ms <= first.started_ms + DAY:
                    stats["首局完成_hit"] += 1
            base = calendar_day(first.started_ms)
            for days, metric in [(1, "次日复玩"), (7, "七日内跨日复玩")]:
                if calendar_day(now) > base + days:
                    stats[metric] += 1
                    if any(0 < calendar_day(p.started_ms) - base <= days for p in plays):
                        stats[metric + "_hit"] += 1
        if any(start <= p.started_ms < until for p in plays):
            stats["players"] += 1
        for i, p in enumerate(plays):
            if start <= p.started_ms < until:
                stats["starts"] += 1
                if p.started_ms + DAY <= now and (p.ended_ms is None or p.ended_ms > p.started_ms + DAY):
                    stats["unknown"] += 1
            if p.state not in ("failed", "exited") or not start <= p.ended_ms < until:
                continue
            if p.ended_ms + RETRY > now:
                continue
            metric = "失败后重玩" if p.state == "failed" else "退出后重玩"
            stats[metric] += 1
            # Ignore concurrent starts; count at most once per failed/exited game.
            for j in range(i + 1, len(plays)):
                delay = plays[j].started_ms - p.ended_ms
                if delay > RETRY:
                    break
                if delay >= 0:
                    stats[metric + "_hit"] += 1
                    break
    return totals


def report(totals, stream):
    writer = csv.writer(stream)
    writer.writerow(["游戏", "开局人数", "开局数", "首次观测人数", "24小时未收尾局数",
                     *(name + suffix for name in METRICS for suffix in ("分子", "分母", "率"))])
    for game, counts in totals.items():
        values = []
        for metric in METRICS:
            hits, eligible = counts[metric + "_hit"], counts[metric]
            values.extend([hits, eligible, f"{hits/eligible:.1%}" if eligible else "—"])
        writer.writerow([GAMES[game], counts["players"], counts["starts"], counts["first"],
                         counts["unknown"], *values])



def html_report(totals, stream, start, until, now, local):
    def stamp(ms):
        return datetime.fromtimestamp(ms / 1000, CHINA).strftime("%Y-%m-%d %H:%M")

    source = "本机样本 · 仅供核对" if local else "小程序 · 已同步账号"
    print("""<!doctype html><html lang="zh-CN"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>游戏体验观察</title><style>
body{font:15px/1.55 system-ui,sans-serif;background:#f3f6f8;color:#153343;margin:0}
main{max-width:1260px;margin:auto;padding:3vw}h1{font-size:28px;margin:.4em 0}
section{overflow:auto;border-radius:14px;border:1px solid #dbe4ea;background:white}
table{border-collapse:collapse;width:100%;font-variant-numeric:tabular-nums}
td,th{padding:10px 14px;text-align:right;white-space:nowrap;border-bottom:1px solid #eef2f6}
tr:hover{background:#effaf8}thead th{background:#1b4050;color:white;font-size:13px}
tbody th{position:sticky;left:0;background:white;text-align:left}b{color:#067569}
small{display:block;color:#526a76}p{color:#405f6e}em{color:#936114;font-style:normal}
</style><main>""", file=stream)
    print(f"<b>{source}</b><h1>13 款游戏体验观察</h1>"
          f"<p>统计区间　{stamp(start)} 至 {stamp(until)}（不含终点）　"
          f"观察至 {stamp(now)}　北京时间</p><section><table><thead>"
          "<tr><th>游戏</th><th>人数 / 开局</th><th>首次观测</th>"
          + "".join(f"<th>{m}率</th>" for m in METRICS)
          + "<th>未收尾</th></tr></thead><tbody>", file=stream)
    for game, c in totals.items():
        print(f"<tr><th>{GAMES[game]}</th><td>{c['players']} / {c['starts']}</td>"
              f"<td>{c['first']}</td>", file=stream)
        for m in METRICS:
            n, d = c[m + "_hit"], c[m]
            if not d:
                print("<td>—</td>", file=stream)
                continue
            tag = "em" if d < 30 else "b"
            print(f"<td><{tag}>{n/d:.1%}</{tag}><small>{n} / {d}</small></td>", file=stream)
        print(f"<td>{c['unknown']}</td></tr>", file=stream)
    print("""</tbody></table></section>
<p>比率下方为分子 / 分母。<em>棕色表示分母不足 30</em>，仅作观察。— 表示没有符合条件的样本。</p>
<p>首局按首次观测到的正式开局归组，24 小时内正常结算即完成，含失败。
次日和七日内复玩分别看第 1 天、第 1–7 天是否再开同款，仅计算已过完整观察期的账号。</p>
<p>失败和主动退出按结束时间归组，10 分钟内同款再开即重玩。解谜游戏没有失败结算时请看退出后重玩。
失误即止类看自然终局，限时及固定题量类以零题成功作为失败代理。未收尾为开局后 24 小时内没有结束记录的局数。</p>
</main></html>""", file=stream)


def local_rows(path):
    import json
    from types import SimpleNamespace
    data = json.loads(path.read_text(encoding="utf-8"))
    log = data.get("data", data)
    plays = {}
    for raw in log["rows"]:
        if raw["game_id"] in GAMES:
            plays[raw["run_id"]] = SimpleNamespace(
                user_id=1, game_id=raw["game_id"], started_ms=raw["started_ms"],
                ended_ms=raw.get("ended_ms"), state=raw["state"])
    return sorted(plays.values(), key=lambda r: (r.game_id, r.started_ms))


def main():
    parser = argparse.ArgumentParser(description="按北京时间统计正式单项游戏；输出无个人标识的 CSV")
    parser.add_argument("--from", dest="start", type=date.fromisoformat, required=True)
    parser.add_argument("--until", type=date.fromisoformat, help="不含当天，默认统计至现在")
    parser.add_argument("--as-of", type=date.fromisoformat, help="观察截止日零点，默认现在")
    parser.add_argument("--html", action="store_true", help="输出可离线打开的 HTML，默认 CSV")
    parser.add_argument("--local", type=Path, help="只读指定的本机对局 JSON，不连接数据库")
    args = parser.parse_args()
    current = int(datetime.now(CHINA).timestamp()*1000)
    now = midnight(args.as_of) if args.as_of else current
    until = midnight(args.until) if args.until else now
    start = midnight(args.start)
    if not start < until <= now <= current:
        parser.error("应满足起始日 < 区间终点 ≤ 观察时间 ≤ 现在")
    def write(rows):
        totals = summarize(rows, start, until, now)
        if args.html:
            html_report(totals, sys.stdout, start, until, now, args.local is not None)
        else:
            report(totals, sys.stdout)

    if args.local:
        write(local_rows(args.local))
        return
    p = PlayObservation
    query = select(p.user_id, p.game_id, p.started_ms, p.ended_ms, p.state).where(
        p.started_ms <= now
    ).order_by(p.user_id, p.game_id, p.started_ms, p.run_id)
    engine = create_engine(get_settings().database_url, hide_parameters=True)
    with engine.connect() as conn:
        rows = conn.execution_options(yield_per=2000).execute(query)
        write(rows)


if __name__ == "__main__":
    main()
