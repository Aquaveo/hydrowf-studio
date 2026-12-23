"""The page's structure, which no other test renders: every element main.js looks up by id is in the template once,
and each form has one field per name (a broken attribute once drew stray inputs that did nothing)."""
import re
from collections import Counter
from html.parser import HTMLParser
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TEMPLATE = (ROOT / "tethysapp/hydrowf_studio/templates/hydrowf_studio/index.html").read_text()
MAIN = (ROOT / "frontend/src/main.js").read_text()


class Page(HTMLParser):
    def __init__(self):
        super().__init__()
        self.ids, self.forms, self.form = Counter(), {}, None

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if "id" in attrs:
            self.ids[attrs["id"]] += 1
        if tag == "form":
            self.form = self.forms.setdefault(attrs.get("id"), Counter())
        elif self.form is not None and tag in ("input", "select", "textarea") and attrs.get("name"):
            self.form[attrs["name"]] += 1

    def handle_endtag(self, tag):
        if tag == "form":
            self.form = None


def parsed() -> Page:
    page = Page()
    page.feed(re.sub(r"{%.*?%}|{{.*?}}", "", TEMPLATE))     # Django's tags aren't HTML
    return page


def test_every_element_main_js_looks_up_is_in_the_template_once():
    page = parsed()
    looked_up = set(re.findall(r'(?:\$|menu)\("([\w-]+)"', MAIN))
    looked_up |= {"view-build", "view-runs", "view-data", "lib-tools", "lib-data"}   # `view-${v}`, `lib-${kind}`
    assert looked_up, "main.js looks nothing up: the pattern no longer matches"
    assert sorted(i for i in looked_up if page.ids[i] != 1) == []
    assert sorted(i for i, n in page.ids.items() if n > 1) == []


def test_each_form_has_one_field_per_name():
    page = parsed()
    assert page.forms["publish-form"] == Counter(
        {"id": 1, "version": 1, "title": 1, "description": 1, "tags": 1, "visibility": 1, "start": 1, "end": 1})
    assert all(n == 1 for form in page.forms.values() for n in form.values())
