"""CSV downloads: the teacher's room export and a student's own results.

Both open in a spreadsheet, so every cell goes through safe_csv first.
"""

import csv
import io
import re

from flask import Response


def safe_csv(value):
    """Stop a spreadsheet treating a cell as a formula."""
    text = str(value)
    return f"'{text}" if text[:1] in ("=", "+", "-", "@") else text


def file_name_part(text):
    """Make text safe for a file name: "Swift Kestrel" becomes "swift-kestrel"."""
    return re.sub(r"[^a-z0-9]+", "-", str(text).lower()).strip("-") or "player"


def csv_download(header, rows, filename):
    """A CSV file the browser saves as `filename`. Rows are lists of cell values."""
    output = io.StringIO()
    writer = csv.writer(output)
    writer.writerow(header)
    for row in rows:
        writer.writerow([safe_csv(cell) for cell in row])
    return Response(
        output.getvalue(),
        mimetype="text/csv",
        headers={"Content-Disposition": f'attachment; filename="{filename}"', "Cache-Control": "no-store"},
    )
