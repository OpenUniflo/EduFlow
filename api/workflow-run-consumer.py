"""Former Cloud Workflow queue entrypoint retained for stale deliveries."""
from fastapi import FastAPI

app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)


@app.post("/{path:path}", status_code=204)
async def ignore_disabled_delivery(path: str):
    """Acknowledge stale deliveries without claiming or executing a Run."""
