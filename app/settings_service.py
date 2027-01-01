"""运行时可变设置（JSON 文件存储，前端可改，引擎实时读取）。

默认值同时定义了键与类型，get() 按默认值类型做转换。
"""

import asyncio
import json
import os
from pathlib import Path

from loguru import logger

from .config import config

DEFAULTS: dict[str, object] = {
    "port": 5477,                # 服务监听端口（保存后需重启生效；RECORDER_PORT 环境变量显式设置时优先）
    "check_interval": 60,        # 循环时间（秒）：开播检测间隔
    "end_confirm_delay": 30,     # 下播确认延迟（秒）：检测到下播后等待再次确认，防瞬时断流误收场，0 = 立即结束
    "max_consecutive_failures": 10,  # 连续检测/录制失败上限：达到后结束本次会话交还轮询
    "retention_days": 0,         # 录制文件保留天数：超期按磁盘文件时间自动清理（每小时检查一次），0 = 永久保留
    "webhook_url": "",           # 事件通知地址（POST JSON）：录制会话开始/结束时回调，留空不启用
    "quality": "OD",             # 录制清晰度：OD | UHD | HD | SD | LD | audio（仅音频）
    "output_format": "auto",     # 录制容器：auto 跟随本次拉流地址后缀 | mkv
    "audio_format": "auto",      # 音频格式：auto 自动 | aac | m4a | mp3；录视频时 auto=跟随源、aac/mp3=转码，仅音频时 auto/m4a=M4A、aac=裸流、mp3=转码
    "stream_type": "auto",       # 拉流协议优先级：auto = 库自动 | flv | hls
    "segment_seconds": 0,        # 视频分段时间（秒），0 = 不分段
    "max_session_hours": 0,     # 单场直播最大录制时长（小时），0 = 不限制
    "min_free_disk_gb": 0.0,     # 录制空间剩余阈值（GB），不足则暂停录制，0 = 不检查
    "force_https": False,        # 强制启用 https 录制（http 流地址改写为 https）
    "flv_direct_download": False,  # FLV 源使用下载器直连录制（httpx 流式下载，低延迟；不支持 ffmpeg_extra_args）
    "proxy_record_platforms": "tiktok, soop, panda, winktv, flextv, popkontv, twitch, liveme, showroom, chzzk, shopee, youtube, lang",  # 默认使用代理录制的平台（逗号分隔的 key，FFmpeg 拉流走全局代理）
    "write_time_subtitle": False,  # 生成时间字幕文件（每秒一条 SRT，正文为当时时间）
    "run_script_after": False,   # 录制完成后执行自定义脚本
    "script_after_cmd": "",      # 自定义脚本执行命令，占位符 {file} {filename} {title} {anchor} {platform} {session_id}
    "max_concurrent": 0,        # 全局最大并发录制数，0 = 不限制
    "max_concurrent_per_platform": 0,  # 平台最大并发录制数，0 = 不限制
    "record_dir": "",            # 录制保存目录，空 = data/recordings
    "ffmpeg_path": "ffmpeg",     # FFmpeg 可执行文件路径
    "ffmpeg_extra_args": "",     # FFmpeg 额外输出参数（追加在输出选项后），空 = 无
    "proxy_addr": "",            # 全局代理（检测与解析用；配合 proxy_record_platforms 也用于拉流），空 = 不使用
    "gql_endpoint": "",          # 自建反代的 GQL 完整端点（如 https://gql.example.com/gql）：非空时把发往 gql.twitch.tv 的请求改写到此地址，代理仍按 proxy_addr 走；空 = 不改写
    "platform_credentials": "[]",  # 平台登录凭证 JSON 数组：[{"platform":"x","cookie":""}]，房间未配 Cookie 时的兜底（streamget 仅支持 Cookie 登录）
    "reconnect_backoff_max": 300,  # 断流/失败重试的最大退避（秒）
    "access_token": "",          # 访问令牌：非空时 REST 与 WS 均需携带（设置页可改，登录界面需填写一致令牌）
    # 允许跨域访问的来源白名单（协议+域名+端口，精确匹配），本机回环来源始终放行
    "allowed_origins": ["https://streamget.02000721.xyz"],
    "file_template": "{platform}/{anchor}/{datetime}_{title}",  # 保存路径模板，占位符：platform/platform_name/anchor/title/remark/room_id/session_id/datetime/date/time/year/month/day/hour/minute/second/quality
}


# 来源归一：去首尾空白与尾部斜杠并去重，缺少 http:// 或 https:// 协议的条目拒绝保存
def normalize_origins(values: object) -> list[str]:
    if not isinstance(values, list):
        raise ValueError("允许的来源必须是字符串列表")
    origins: list[str] = []
    for item in values:
        origin = str(item).strip().rstrip("/")
        if not origin:
            continue
        if not origin.startswith(("http://", "https://")):
            raise ValueError(f"来源 {origin} 缺少 http:// 或 https:// 协议")
        if origin not in origins:
            origins.append(origin)
    return origins


class SettingsService:
    """设置存储：data/settings.json。读写走内存缓存，写入原子替换。"""

    def __init__(self) -> None:
        self._cache: dict[str, object] = {}
        self._lock = asyncio.Lock()
        self._path: Path = config.data_dir / "settings.json"

    async def load(self) -> None:
        if self._path.exists():
            try:
                data = json.loads(self._path.read_text(encoding="utf-8"))
                if isinstance(data, dict):
                    self._migrate_audio_format(data)
                    self._migrate_output_format(data)
                    self._migrate_segment(data)
                    self._cache = data
                    return
            except (json.JSONDecodeError, OSError) as exc:
                logger.warning("设置文件损坏，将重建：{}", exc)
        # JSON 不存在或损坏：从默认值重建
        self._cache = {}
        self._persist()

    @staticmethod
    def _migrate_audio_format(data: dict) -> None:
        """旧版 audio_format(m4a/aac/mp3/copy) + audio_track_format 合并为统一 audio_format(auto/aac/m4a/mp3)。"""
        fmt = data.get("audio_format")
        track = data.pop("audio_track_format", None)
        if fmt in ("auto", "aac", "m4a", "mp3"):
            # m4a 新旧语义在输出上等价；但旧库附带视频音频轨偏好时以偏好为准
            if fmt == "m4a" and track in ("mp3", "aac"):
                data["audio_format"] = track
            return
        if track in ("mp3", "aac"):  # 以旧视频音频轨设置为准
            data["audio_format"] = track
        elif fmt == "mp3":  # 旧"仅音频转 MP3"→ 统一转 MP3
            data["audio_format"] = "mp3"
        else:  # copy/缺失 → 自动
            data["audio_format"] = "auto"

    @staticmethod
    def _migrate_output_format(data: dict) -> None:
        """旧版固定 mp4/flv 改为 auto（跟随源），并清理已移除的转封装设置。"""
        data.pop("auto_convert_mp4", None)
        data.pop("delete_original_after_convert", None)
        if data.get("output_format") in ("mp4", "flv"):
            data["output_format"] = "auto"

    @staticmethod
    def _migrate_segment(data: dict) -> None:
        """旧版分段开关并入 segment_seconds：关闭写 0，开启但缺省时恢复 1800 秒。"""
        enabled = data.pop("segment_enabled", None)
        if enabled is None:
            return
        flag = enabled if isinstance(enabled, bool) else str(enabled).lower() in ("1", "true", "yes")
        if not flag:
            data["segment_seconds"] = 0
        elif int(data.get("segment_seconds") or 0) <= 0:
            data["segment_seconds"] = 1800

    def get(self, key: str):
        if key not in DEFAULTS:
            raise KeyError(f"未知设置项: {key}")
        raw = self._cache.get(key)
        if raw is None or raw == "":
            # 空字符串按类型回退默认值（int/bool 无法解析空串）
            return DEFAULTS[key]
        default = DEFAULTS[key]
        try:
            if isinstance(default, bool):
                return raw if isinstance(raw, bool) else str(raw).lower() in ("1", "true", "yes")
            if isinstance(default, int):
                return int(float(raw))
            if isinstance(default, float):
                return float(raw)
            if isinstance(default, list):
                # 列表项统一为去空白的字符串并丢弃空项，存储值不是列表时回退默认值
                if not isinstance(raw, list):
                    return default
                return [str(item).strip() for item in raw if str(item).strip()]
            return str(raw)
        except (ValueError, TypeError):
            logger.warning("设置项 {} 值非法: {!r}，回退默认值", key, raw)
            return default

    def all(self) -> dict[str, object]:
        return {key: self.get(key) for key in DEFAULTS}

    async def set_many(self, updates: dict[str, object]) -> None:
        unknown = set(updates) - set(DEFAULTS)
        if unknown:
            raise ValueError(f"未知设置项: {', '.join(sorted(unknown))}")
        if "allowed_origins" in updates:
            # 来源在保存时归一并校验协议，不合规条目直接拒绝，避免残缺来源进入白名单
            updates = {**updates, "allowed_origins": normalize_origins(updates["allowed_origins"])}
        async with self._lock:
            self._cache.update({k: v for k, v in updates.items() if v is not None})
            self._persist()

    def _persist(self) -> None:
        """写 JSON（临时文件 + 原子替换，避免写一半损坏）。"""
        self._path.parent.mkdir(parents=True, exist_ok=True)
        tmp = self._path.with_suffix(".json.tmp")
        tmp.write_text(
            json.dumps(self._cache, ensure_ascii=False, indent=2, sort_keys=True),
            encoding="utf-8",
        )
        os.replace(tmp, self._path)

    def record_root(self) -> Path:
        """录制文件根目录：设置了绝对路径用之，否则相对 data_dir。"""
        custom = str(self.get("record_dir") or "")
        if custom:
            path = Path(custom)
            return path if path.is_absolute() else config.data_dir / path
        return config.data_dir / "recordings"
