"""Load test (SPEC.md 12): 60 simulated players across two rooms submit scores,
and the live board updates reach the event stream within 2 seconds."""

import json
import threading
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor

PLAYERS_PER_ROOM = 30


def call(base, method, path, body=None):
    data = None if body is None else json.dumps(body).encode()
    request = urllib.request.Request(base + path, data=data, method=method, headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(request, timeout=10) as response:
        return json.load(response)


class StreamListener(threading.Thread):
    """Reads a room's event stream and notes when every player has a level 1 score on it."""

    def __init__(self, url, players):
        super().__init__(daemon=True)
        self.url = url
        self.players = players
        self.complete_at = None
        self.connected = threading.Event()

    def run(self):
        with urllib.request.urlopen(self.url, timeout=30) as stream:
            data = None
            for raw in stream:
                line = raw.decode("utf-8").rstrip("\n")
                if line.startswith("data: "):
                    data = json.loads(line[6:])
                elif line == "" and data is not None:
                    self.connected.set()
                    if len(data["byLevel"]["level1"]) == self.players:
                        self.complete_at = time.monotonic()
                        return
                    data = None


def test_sixty_players_in_two_rooms(live_app, live_server, make_room):
    live_app.config["RATE_JOIN"] = "1000 per minute"  # every simulated player is on one address
    rooms = [make_room(), make_room()]

    listeners = [StreamListener(f"{live_server}/api/rooms/{code}/stream", PLAYERS_PER_ROOM) for code in rooms]
    for listener in listeners:
        listener.start()
        assert listener.connected.wait(5)

    def play(index):
        code = rooms[index % 2]
        nickname = call(live_server, "GET", f"/api/nicknames?room={code}")["nicknames"][0]
        token = call(live_server, "POST", f"/api/rooms/{code}/join", {"nickname": nickname})["token"]
        return call(live_server, "POST", "/api/scores", {
            "token": token, "level": "level1", "score": index % 101, "timeMs": 60_000 + index, "mistakeKeys": ["level1:L1-02"],
        })

    with ThreadPoolExecutor(max_workers=20) as pool:
        replies = list(pool.map(play, range(2 * PLAYERS_PER_ROOM)))
    finished = time.monotonic()
    assert all(reply["attempt"] == 1 for reply in replies)

    for listener in listeners:
        listener.join(10)
        assert listener.complete_at is not None, "the board never showed every player"
        assert listener.complete_at - finished < 2.0

    for code in rooms:
        board = call(live_server, "GET", f"/api/rooms/{code}/board")
        assert len(board["overall"]) == PLAYERS_PER_ROOM
        assert len({row["nickname"] for row in board["overall"]}) == PLAYERS_PER_ROOM
