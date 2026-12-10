# Maple Street Library print-book renewals

When a reader asks to renew a print book, use the loan’s remaining renewal count and its current hold records. Apply these rules in order.

1. If another reader has an active hold, decline the renewal so the waiting reader can receive the book. Report `active_hold` even when the borrower has also used every renewal.
2. If the borrower has zero renewals left, decline and ask them to return the book. Report `renewal_limit`.
3. Otherwise, approve the renewal and report `eligible`.

Match readers by their exact reader IDs. Ignore cancelled holds and holds belonging to the borrower. When several holds are listed, any active hold belonging to another reader takes priority.

The desk records an approval as `renew` and a refusal as `decline`.
