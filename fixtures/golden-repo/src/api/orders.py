from fastapi import FastAPI

app = FastAPI()


@app.post("/v2/orders")
def create_order(payload: dict):
    return payload


@app.get("/v2/orders/{order_id}")
def get_order(order_id: str):
    return {"id": order_id}
