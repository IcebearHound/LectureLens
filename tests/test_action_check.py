from unittest import TestCase


def row(n, text, **extras):
    return dict(n=n, text=text, **extras)


class ActionChecks(TestCase):
    def test_two_stacks_need_both_branches_and_another_demonstration(self):
        from server.action_check import compare

        push = "E→id {symbols.push(u); level.push(0);}"
        take = "x=symbols.pop();i=level.pop();"
        look = "x=symbols.peek();i=level.pop();"
        steps = f"(5) D→EA {{{take}}} (6) D→E {{{look}}}"
        peer = row(6, "D→EA {" + take + "}")
        source = row(3, push + steps)
        refs = compare([source, peer])[3][1]
        self.assertEqual([(r["n"], r["focus"]) for r in refs], [(3, "peek()"), (3, "pop()"), (6, "pop()")])
        self.assertFalse(compare([source]))
        self.assertFalse(compare([row(3, steps), peer]))
        self.assertFalse(compare([source, dict(peer, section="another unit")]))
        self.assertFalse(compare([row(3, push + steps.replace("level.pop", "counter.pop", 1)), peer]))

    def test_two_updates_need_matching_receiver_and_support(self):
        from server.action_check import compare

        text = "D→X {add(X.length); pos+=X.length;pos+=X.lengt;}"
        same = [row(1, text), row(2, text)]
        self.assertEqual(set(compare(same)), {1, 2})
        self.assertFalse(compare([same[0], row(2, "", ocr=text)]))
        for variant in (
            text.replace("X.lengt;", "Y.lengt;"),
            text.replace("pos+=X.lengt;", "next+=X.lengt;"),
            text.replace("add(X.length);", ""),
            text + "X.lengt=10;",
        ):
            self.assertFalse(compare([row(1, variant), row(2, variant)]))

    def test_rule_key_includes_section_number_and_production(self):
        from server.action_check import compare

        before = "(7) S→ABC {u=left.pop();v=right.pop();save(u,v);}"
        after = before.replace("save", "mode=plain;save")
        short = row(1, before)
        pair = compare([short, row(2, after)])
        self.assertEqual(set(pair), {1, 2})
        self.assertEqual(pair[1][1][1]["focus"], "mode=plain;")
        self.assertFalse(compare([short, row(2, after, section="other")]))
        for variant in (
            after.replace("(7)", "(8)"),
            after.replace("ABC", "AB"),
            after.replace("save", "commit"),
            after.replace("mode=plain;", "reset();"),
        ):
            self.assertFalse(compare([short, row(2, variant)]))

    def test_reveal_never_joins_shapes_and_ignores_disappearing_text(self):
        from server.action_check import reveal

        quote = "k=outer.pop();keep(k)"
        event = dict(text=quote, action="in")
        frames = [[dict(event, action="out")], [dict(event, text=quote[:7]), dict(event, text=quote[7:])]]
        self.assertIsNone(reveal(quote, frames))
        self.assertEqual(
            reveal(quote, [*frames, [dict(event, text=" k = outer.pop(); keep(k);")], [event]]), 3
        )
        self.assertIsNone(reveal(quote.upper(), [[event]]))
