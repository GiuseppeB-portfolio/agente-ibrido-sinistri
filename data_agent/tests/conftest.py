import os
import tempfile
from pathlib import Path

# Il servizio si rifiuta di partire senza chiave: nei test ne basta una finta, l'API non viene chiamata.
os.environ["ANTHROPIC_API_KEY"] = "chiave-finta-per-i-test"
# I test non devono toccare le metriche vere del servizio.
os.environ["METRICS_DB_PATH"] = str(Path(tempfile.mkdtemp(prefix="metriche-")) / "metriche.db")

from functools import cache  # noqa: E402

import pytest  # noqa: E402

import sandbox  # noqa: E402

docker_pronto = cache(lambda: sandbox.disponibile(timeout=15))


@pytest.hookimpl(tryfirst=True)
def pytest_runtest_setup(item):
    """Senza Docker i test sul container vengono saltati. Con DOCKER_OBBLIGATORIO=1, come nella CI,
    falliscono: un test di sicurezza saltato in silenzio sembrerebbe superato."""
    if item.get_closest_marker("docker") and not docker_pronto():
        motivo = "Docker spento o immagine della sandbox non costruita"
        if os.getenv("DOCKER_OBBLIGATORIO") == "1":
            pytest.fail(motivo, pytrace=False)
        pytest.skip(motivo)
