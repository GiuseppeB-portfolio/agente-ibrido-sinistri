# Ambiente isolato in cui gira il codice Python scritto dal modello.
# Costruzione (dalla cartella principale del progetto):
#     docker build -t penisola-sandbox:1 data_agent/sandbox_image
# I limiti (niente rete, sola lettura, memoria, processi) sono imposti all'avvio da sandbox.py.
FROM python:3.12-slim

COPY requirements.txt /app/requirements.txt
RUN pip install --no-cache-dir -r /app/requirements.txt \
    # cache dei font preparata ora: a runtime il filesystem è in sola lettura
    && MPLCONFIGDIR=/app/mpl python -c "import matplotlib.pyplot" \
    && chmod -R a+rX /app

COPY worker.py /app/worker.py

ENV HOME=/tmp \
    MPLBACKEND=Agg \
    MPLCONFIGDIR=/tmp/mpl \
    PYTHONDONTWRITEBYTECODE=1 \
    OMP_NUM_THREADS=1 \
    OPENBLAS_NUM_THREADS=1

USER 10001:10001
WORKDIR /tmp
ENTRYPOINT ["python", "-u", "/app/worker.py"]
