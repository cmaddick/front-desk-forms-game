"""Generated nicknames: adjective + animal, such as "Swift Kestrel" (SPEC.md 5).

The lists were written by hand and checked: only friendly words, nothing about
looks, size or intelligence, no animals that are used as insults or slang,
and no pair that combines into something unkind. Change them with care, and
run the tests afterwards (tests/test_nicknames.py).
"""

import secrets

ADJECTIVES = [
    "Swift", "Calm", "Bright", "Brave", "Gentle", "Happy", "Jolly", "Kind", "Lucky", "Merry",
    "Noble", "Polite", "Quick", "Quiet", "Rapid", "Steady", "Sunny", "Tidy", "Witty", "Zesty",
    "Bold", "Cheerful", "Cosmic", "Daring", "Eager", "Fearless", "Friendly", "Golden", "Graceful", "Helpful",
    "Honest", "Keen", "Lively", "Loyal", "Mighty", "Nimble", "Patient", "Peaceful", "Plucky", "Radiant",
    "Silver", "Spirited", "Stellar", "Thoughtful", "Upbeat", "Valiant", "Vivid", "Wise", "Breezy", "Chirpy",
    "Cosy", "Dazzling", "Glowing", "Hopeful", "Jazzy", "Mellow", "Nifty", "Snappy", "Sterling", "Trusty",
]

ANIMALS = [
    "Kestrel", "Otter", "Badger", "Falcon", "Heron", "Puffin", "Robin", "Wren", "Owl", "Hare",
    "Fox", "Panda", "Koala", "Lynx", "Dolphin", "Seal", "Penguin", "Tiger", "Lion", "Leopard",
    "Cheetah", "Zebra", "Giraffe", "Llama", "Alpaca", "Bison", "Gazelle", "Meerkat", "Lemur", "Gecko",
    "Tortoise", "Turtle", "Salmon", "Starfish", "Octopus", "Bee", "Dragonfly", "Ladybird", "Firefly", "Hedgehog",
    "Squirrel", "Wombat", "Kangaroo", "Platypus", "Albatross", "Pelican", "Flamingo", "Toucan", "Parrot", "Kingfisher",
    "Eagle", "Hawk", "Osprey", "Narwhal", "Seahorse", "Panther", "Jaguar", "Ocelot", "Quokka", "Axolotl",
]

_random = secrets.SystemRandom()


def is_valid(nickname):
    """True if the nickname is one this generator could have made (no free text allowed)."""
    parts = str(nickname).split(" ")
    return len(parts) == 2 and parts[0] in ADJECTIVES and parts[1] in ANIMALS


def random_nickname():
    return f"{_random.choice(ADJECTIVES)} {_random.choice(ANIMALS)}"


def suggestions(count=3, taken=frozenset()):
    """`count` different nicknames that nobody in the room is using yet."""
    names = []
    while len(names) < count:
        name = random_nickname()
        if name not in taken and name not in names:
            names.append(name)
    return names


def reroll(taken):
    """A nickname nobody in the room is using (used when two players pick the same one)."""
    return suggestions(1, taken)[0]
