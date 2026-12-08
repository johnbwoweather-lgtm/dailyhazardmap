#!/usr/bin/env python3
"""Send the daily weather email through Mailchimp (does what the Zapier zap did).

Creates a regular Mailchimp campaign from your saved Mailchimp template and
sends it to your audience. (If MAILCHIMP_TEMPLATE_ID is not set, it uses
email/template.html instead.) Settings come from GitHub secrets / environment variables:

  MAILCHIMP_API_KEY    your Mailchimp API key (ends in something like -us21)
  MAILCHIMP_LIST_ID    the Audience ID to send to
  MAILCHIMP_FROM_NAME  sender name shown in the inbox
  MAILCHIMP_REPLY_TO   reply-to email address (must be verified in Mailchimp)
  MAILCHIMP_TEMPLATE_ID  the ID of your saved Mailchimp email template
  EMAIL_SUBJECT        optional; {date} is replaced with today's date
  TEST_EMAIL           optional; if set, sends only a test to this address
  DRY_RUN=1            optional; prints what would be sent, sends nothing
"""
import base64
import json
import os
import sys
import urllib.error
import urllib.request
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parent.parent
TEMPLATE = ROOT / "email" / "template.html"


def env(name, default=None, required=True):
    v = os.environ.get(name, "").strip() or default
    if required and not v:
        sys.exit(f"Missing setting: {name} (add it under Settings > Secrets and variables > Actions)")
    return v


def build_html(body):
    """Wrap the template in a full page and make sure it has an unsubscribe link,
    which Mailchimp requires before it will send."""
    footer = ""
    if "*|UNSUB|*" not in body:
        footer = ('<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" '
                  'style="max-width:800px;margin:0 auto;"><tr><td style="font-family:Arial,Helvetica,sans-serif;'
                  'padding:16px 4px;font-size:11px;color:#6b7280;text-align:center;">'
                  'You are receiving this because you subscribed to BWO Weather.<br>'
                  '*|LIST:ADDRESSLINE|*<br>'
                  '<a href="*|UPDATE_PROFILE|*" style="color:#6b7280;">Update preferences</a> · '
                  '<a href="*|UNSUB|*" style="color:#6b7280;">Unsubscribe</a></td></tr></table>')
    return ('<!DOCTYPE html><html><head><meta charset="utf-8">'
            '<meta name="viewport" content="width=device-width,initial-scale=1"></head>'
            f'<body style="margin:0;padding:0;background:#ffffff;">{body}{footer}</body></html>')


class Mailchimp:
    def __init__(self, key):
        dc = key.rsplit("-", 1)[-1]
        self.base = f"https://{dc}.api.mailchimp.com/3.0"
        self.auth = "Basic " + base64.b64encode(f"bwo:{key}".encode()).decode()

    def call(self, method, path, data=None):
        req = urllib.request.Request(self.base + path, method=method,
                                     data=json.dumps(data).encode() if data is not None else None,
                                     headers={"Authorization": self.auth, "Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=60) as r:
                raw = r.read()
                return json.loads(raw) if raw else {}
        except urllib.error.HTTPError as e:
            detail = e.read().decode(errors="replace")
            try:
                j = json.loads(detail)
                detail = f"{j.get('title')}: {j.get('detail')} {j.get('errors') or ''}"
            except ValueError:
                pass
            sys.exit(f"Mailchimp said no ({method} {path}, HTTP {e.code}): {detail}")


def main():
    dry = os.environ.get("DRY_RUN") == "1"
    key = env("MAILCHIMP_API_KEY", "dry-us1" if dry else None)
    list_id = env("MAILCHIMP_LIST_ID", "LIST" if dry else None)
    from_name = env("MAILCHIMP_FROM_NAME", "BWO Weather")
    reply_to = env("MAILCHIMP_REPLY_TO", "john.bwoweather@gmail.com")
    test_to = env("TEST_EMAIL", required=False)
    template_id = env("MAILCHIMP_TEMPLATE_ID", required=False)

    today = datetime.now(ZoneInfo("America/Chicago"))
    date_txt = f"{today:%A}, {today:%B} {today.day}, {today.year}"
    subject = env("EMAIL_SUBJECT", "Daily Weather Hazards – {date}").replace("{date}", date_txt)
    if template_id:
        if not template_id.isdigit():
            sys.exit(f"MAILCHIMP_TEMPLATE_ID should be a number, got: {template_id}")
        content = {"template": {"id": int(template_id)}}
        what = f"Mailchimp template {template_id}"
    else:
        content = {"html": build_html(TEMPLATE.read_text(encoding="utf-8"))}
        what = f"email/template.html ({len(content['html']):,} characters)"

    campaign = {
        "type": "regular",
        "recipients": {"list_id": list_id},
        "settings": {"subject_line": subject, "title": f"Daily weather {today:%Y-%m-%d}",
                     "from_name": from_name, "reply_to": reply_to},
    }
    if dry:
        print(json.dumps(campaign, indent=2))
        print(f"Content: {what}")
        print("DRY RUN - nothing sent.")
        return

    mc = Mailchimp(key)
    c = mc.call("POST", "/campaigns", campaign)
    cid = c["id"]
    mc.call("PUT", f"/campaigns/{cid}/content", content)

    if test_to:
        mc.call("POST", f"/campaigns/{cid}/actions/test",
                {"test_emails": [e.strip() for e in test_to.split(",")], "send_type": "html"})
        print(f"Test email sent to {test_to}. The campaign is left as a draft in Mailchimp.")
        return

    check = mc.call("GET", f"/campaigns/{cid}/send-checklist")
    if not check.get("is_ready"):
        problems = "; ".join(f"{i.get('heading')}: {i.get('details')}" for i in check.get("items", []) if i.get("type") == "error")
        sys.exit(f"Mailchimp won't send yet: {problems}")
    mc.call("POST", f"/campaigns/{cid}/actions/send")
    print(f"Sent \"{subject}\" (campaign {cid}).")


if __name__ == "__main__":
    main()
