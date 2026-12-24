from io import StringIO
from time import time
from types import SimpleNamespace

from sqlalchemy import select

from app.models import PlayObservation
from app.play_report import DAY, RETRY, report, summarize


def test_authenticated_order_independent_ingest(client, login, engine):
    url = "/api/play-observations"
    now = int(time()*1000)
    event = dict(run_id="run_abcd", game_id="netwalk", started_ms=now, state="active")
    done = dict(event, ended_ms=now+2000, state="completed")
    assert client.post(url, json=[event]).status_code == 401
    for name in ("alice", "bob"):
        token, _ = login(name)
        headers = {"Authorization": "Bearer " + token}
        for bad in [dict(event, user_id=23), dict(event, game_id="other"), dict(done, ended_ms=1),
                    dict(done, state="active"), dict(event, state="failed")]:
            assert client.post(url, headers=headers, json=[bad]).status_code == 422
        if name == "alice":
            assert client.post(url, headers=headers, json=[event]).status_code == 200
        for item in [done, done, event, dict(done, state="exited")]:
            assert client.post(url, headers=headers, json=[item]).json() == {"accepted": 1}
    with engine.connect() as conn:
        assert conn.scalars(select(PlayObservation.state)).all() == ["completed", "completed"]


def test_cohort_windows_and_denominators():
    base = DAY*10 - 8*3600000
    def play(user, start, state="failed", end=None):
        return SimpleNamespace(user_id=user, game_id="mental-math", started_ms=base+start,
                               ended_ms=None if state == "active" else base+(end or start+2000), state=state)
    rows = [
        play(1,-DAY), play(1,1,"active"),
        play(2,DAY-5000), play(2,DAY-3000+RETRY,"completed"), play(2,DAY*2),
        play(3,0,"exited"), play(3,2001,"completed"), play(3,DAY*7,"completed"),
        play(4,DAY-3000,"active"), play(4,8*DAY,"completed"),
    ]
    counts = summarize(rows, base, base+DAY, base+8*DAY)["mental-math"]
    assert counts["players"] == 4 and counts["first"] == 3
    assert counts["首局完成"] == 3 and counts["首局完成_hit"] == 1
    assert counts["失败后重玩"] == counts["失败后重玩_hit"] == 1
    assert counts["退出后重玩_hit"] == 1
    assert counts["次日复玩_hit"] == 1 and counts["七日内跨日复玩_hit"] == 2
    assert counts["unknown"] == 2
    immature = summarize(rows, base, base+DAY, base+DAY)
    assert not immature["mental-math"]["失败后重玩"]
    assert not immature["mental-math"]["七日内跨日复玩"]
    output = StringIO()
    report(immature, output)
    assert "—" in output.getvalue() and len(output.getvalue().splitlines()) == 14


def test_private_reports_and_database_query(client, login, settings, monkeypatch, capsys):
    from app import play_report
    from datetime import datetime
    import sys
    now = int(time()*1000)
    token, _ = login("alice")
    data = dict(run_id="run_private_1", game_id="hidato", started_ms=now-9*DAY,
                ended_ms=now-9*DAY+1000, state="completed")
    headers = {"Authorization": "Bearer " + token}
    result = client.post("/api/play-observations", headers=headers, json=[data])
    assert result.status_code == 200
    monkeypatch.setattr(play_report, "get_settings", lambda: settings)
    start = datetime.fromtimestamp((now-10*DAY)/1000, play_report.CHINA).date()
    monkeypatch.setattr(sys, "argv", ["report", "--from", str(start), "--html"])
    play_report.main()
    report_text = capsys.readouterr().out
    assert "100.0%" in report_text and "连数迷阵" in report_text
    assert "run_private_1" not in report_text and "alice" not in report_text
