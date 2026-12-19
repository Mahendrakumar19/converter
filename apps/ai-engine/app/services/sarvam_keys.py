import httpx


def sarvam_keys(value: str) -> list[str]:
    return list(dict.fromkeys(part.strip() for part in value.split(",") if part.strip()))


def sarvam_post(client: httpx.Client, keys: list[str], url: str, **kwargs) -> httpx.Response:
    current = client.headers.get("api-subscription-key")
    ordered = sorted(keys, key=lambda key: key != current)
    for index, key in enumerate(ordered):
        response = client.post(url, headers={"api-subscription-key": key}, **kwargs)
        if response.is_success:
            client.headers["api-subscription-key"] = key
            return response
        if response.status_code not in (401, 402, 403, 429) or index == len(ordered) - 1:
            return response
    raise ValueError("No Sarvam API key configured.")
