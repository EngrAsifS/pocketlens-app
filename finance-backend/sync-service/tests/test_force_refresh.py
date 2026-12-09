"""Manual Sync asks Plaid to re-check the bank (/transactions/refresh); the
on-open auto sync and cron must not (Plaid bills every refresh call). A failed
refresh must never block the normal incremental sync."""
import sync
from tests.fakes import FakeSupabase

USER = "u-1"


class _RefreshPlaid:
    def __init__(self, fail=False):
        self.fail = fail
        self.refresh_tokens = []

    def transactions_refresh(self, req):
        self.refresh_tokens.append(req.access_token)
        if self.fail:
            raise RuntimeError("plaid down")


def _run(monkeypatch, force_refresh, fail=False):
    db = FakeSupabase(tables={"plaid_items": [{
        "id": "i-1", "user_id": USER, "is_active": True, "access_token": "tok-ws",
        "plaid_item_id": "p-1", "institution_name": "Wealthsimple", "cursor": "c",
    }]})
    plaid = _RefreshPlaid(fail=fail)
    synced = []
    monkeypatch.setattr(sync, "get_supabase", lambda: db)
    monkeypatch.setattr(sync, "get_plaid_for_item", lambda supabase, item: plaid)
    monkeypatch.setattr(sync, "_ensure_institution_branding", lambda *a: None)
    monkeypatch.setattr(sync, "load_guess_context", lambda uid: {})
    monkeypatch.setattr(sync, "sync_item", lambda *a, **k: synced.append(a[2]["id"]))
    monkeypatch.setattr(sync, "_finalize_user", lambda *a, **k: None)
    sync.run_sync(USER, force_refresh=force_refresh)
    return plaid, synced


def test_manual_sync_requests_plaid_refresh(monkeypatch):
    plaid, synced = _run(monkeypatch, force_refresh=True)
    assert plaid.refresh_tokens == ["tok-ws"]
    assert synced == ["i-1"]


def test_auto_sync_does_not_refresh(monkeypatch):
    plaid, synced = _run(monkeypatch, force_refresh=False)
    assert plaid.refresh_tokens == []
    assert synced == ["i-1"]


def test_failed_refresh_still_syncs(monkeypatch):
    plaid, synced = _run(monkeypatch, force_refresh=True, fail=True)
    assert plaid.refresh_tokens == ["tok-ws"]
    assert synced == ["i-1"]
