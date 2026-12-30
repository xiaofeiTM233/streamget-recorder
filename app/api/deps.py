"""API 层公共依赖：可选访问令牌鉴权、app.state 访问。"""

import secrets

from fastapi import Header, HTTPException, Request


# 常量时间比较防止耗时差异泄露令牌；编码为 bytes 是因为 compare_digest 对非 ASCII 的 str 抛异常
def _matches_token(candidate: str | None, token: str) -> bool:
    if candidate is None:
        return False
    return secrets.compare_digest(candidate.encode("utf-8"), token.encode("utf-8"))


async def require_token(
    request: Request, authorization: str | None = Header(default=None)
) -> None:
    """access_token 设置为空时不启用鉴权。支持 Header 或 ?token= 查询参数（文件下载用）。"""
    token = str(request.app.state.settings_svc.get("access_token") or "")
    if not token:
        return
    bearer = authorization[len("Bearer ") :] if authorization and authorization.startswith("Bearer ") else None
    if _matches_token(bearer, token) or _matches_token(request.query_params.get("token"), token):
        return
    raise HTTPException(status_code=401, detail="未授权：访问令牌缺失或不正确")


def get_state(request: Request):
    return request.app.state
