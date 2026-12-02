"""Routes the students use: the game page and the scenario packs.

Joining rooms, nicknames, scores and the live board are added in milestone 3.
"""

from flask import Blueprint, abort, current_app, jsonify, render_template

game = Blueprint("game", __name__)


@game.get("/")
def game_page():
    """The game itself. Everything after this is plain JavaScript in the browser."""
    pack_id = current_app.config["DEFAULT_SCENARIO"]
    return render_template("game.html", pack_id=pack_id)


@game.get("/api/scenarios/<pack_id>")
def scenario_pack(pack_id):
    """A scenario pack that passed its checks at start-up."""
    pack = current_app.config["SCENARIO_PACKS"].get(pack_id)
    if pack is None:
        abort(404)
    return jsonify(pack)


@game.get("/healthz")
def health_check():
    """Used by Docker to see that the app is up."""
    return jsonify(status="ok")
