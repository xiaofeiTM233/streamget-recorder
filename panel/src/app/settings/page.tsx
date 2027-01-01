"use client";

import {
  App as AntApp,
  Button,
  Card,
  Checkbox,
  Flex,
  Form,
  Input,
  InputNumber,
  Modal,
  Segmented,
  Select,
  Switch,
  Table,
  Tag,
  Tooltip,
  Typography,
} from "antd";
import {
  BellOutlined,
  ClockCircleOutlined,
  FolderOutlined,
  GlobalOutlined,
  LockOutlined,
  PlusOutlined,
  QuestionCircleOutlined,
  VideoCameraOutlined,
} from "@ant-design/icons";
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import type { InputRef } from "antd";
import type { ColumnsType } from "antd/es/table";
import { CARD_STYLES, CardTitle } from "@/components/CardTitle";
import { usePlatforms, useSettings, useSettingsMutation } from "@/lib/api";
import { applyLocalToken } from "@/lib/connection";
import { QUALITY_LABELS, type PlatformInfo } from "@/lib/types";

// 平台登录凭证行（存储为 JSON 数组字符串：platform_credentials）
interface CredRow {
  platform: string;
  cookie: string;
}

function parseCreds(raw: unknown): CredRow[] {
  try {
    const arr = JSON.parse(String(raw ?? "[]"));
    if (!Array.isArray(arr)) return [];
    return arr.map((r) => ({
      platform: String(r?.platform ?? ""),
      cookie: String(r?.cookie ?? ""),
    }));
  } catch {
    return [];
  }
}

// 文本/数字输入类字段：失去焦点时才保存，不逐字提交；开关/下拉等即时保存
const TEXT_FIELDS = new Set([
  "file_template",
  "record_dir",
  "ffmpeg_path",
  "ffmpeg_extra_args",
  "proxy_addr",
  "gql_endpoint",
  "script_after_cmd",
  "webhook_url",
  "port",
  "check_interval",
  "end_confirm_delay",
  "reconnect_backoff_max",
  "segment_seconds",
  "max_session_hours",
  "min_free_disk_gb",
  "max_consecutive_failures",
  "retention_days",
  "max_concurrent",
  "max_concurrent_per_platform",
  "access_token",
  "allowed_origins",
]);

// 下拉控件的固定宽度，保证各设置行右侧控件左缘对齐；窄列下由最大宽度兜底不溢出
const SELECT_STYLE = { width: 160, maxWidth: "100%" } as const;

const DEFAULT_TEMPLATE = "{platform}/{anchor}/{datetime}_{title}";
const INTERVAL_PRESETS = [60, 120, 300];
const CODE_FONT = "var(--ant-font-family-code, ui-monospace, SFMono-Regular, Menlo, Consolas, monospace)";

const SUM_STYLE: CSSProperties = {
  fontSize: 14,
  color: "var(--ant-color-text-secondary)",
  maxWidth: 196,
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
};

const SUM_CODE_STYLE: CSSProperties = { ...SUM_STYLE, fontSize: 12, fontFamily: CODE_FONT };
const HINT_STYLE: CSSProperties = {
  marginBottom: 8,
  fontSize: 12,
  lineHeight: "20px",
  color: "var(--ant-color-text-tertiary)",
};

const CHECK_INTERVAL_TIP =
  "未开播房间的轮询周期，实际间隔在设定值上下浮动 15%。单独设置过检测间隔的房间优先按房间配置执行。";
const END_CONFIRM_TIP =
  "录制过程中首次检测到下播时，等待设定秒数后再次确认，仍为下播才结束录制；若恢复开播则继续录制。设为 0 时不二次确认。范围 0–600 秒。";
const RECONNECT_TIP =
  "间隔按 5、10、20、40… 秒翻倍增长，每档均受此上限约束（含第 1 次重试）。设为 0 表示不额外等待。";
const MAX_FAILURES_TIP =
  "解析或录制连续失败达到设定次数后结束本次录制会话，回到定时轮询。成功开始拉流后计数清零。范围 1–100 次。";
const AUDIO_FORMAT_TIP =
  "录制视频时自动与 M4A 复制源音轨，AAC 与 MP3 实时转码；仅音频时 M4A 与自动输出 .m4a，AAC 输出 .aac，MP3 输出 .mp3。";
const SEGMENT_TIP = "非 0 取值范围为 30 至 86400 秒。不分段时，断线重连仍会产生新文件。";
const MAX_SESSION_TIP =
  "累计达到设定小时数后结束当前录制会话，回到轮询检测。在未分段的长录制中，需分段边界生效。";
const DISK_TIP =
  "每段开始前检查保存目录所在磁盘空间；不足时暂缓创建新文件并按退避间隔重试，等待期间计入连续失败次数。设为 0 不检查。";
const RETENTION_TIP = "每小时按文件最后修改时间清理一次保存目录，并移除空子目录；不影响面板中的历史记录。";
const FLV_TIP =
  "仅对 FLV 流且非 MKV、非仅音频的录制生效。直连时不经过 FFmpeg，编码器附加参数不生效，分段与时间字幕功能不受影响。";
const GQL_TIP =
  "发往 gql.twitch.tv 的请求替换为该完整地址（需含路径），用于自建反代。该请求仍按代理地址设置决定出口，与视频拉流地址无关。";
const SUBTITLE_TIP = "每个分段生成同名 .srt 文件，每秒写入一条本地时间，用于后期对轴。「仅音频」模式不生成。";

const TEMPLATE_SAMPLES: Record<string, string> = {
  platform: "douyin",
  platform_name: "抖音",
  anchor: "示例主播",
  title: "晚间直播",
  remark: "日常",
  room_id: "12",
  session_id: "108",
  datetime: "20260101_200000",
  date: "20260101",
  time: "200000",
  year: "2026",
  month: "01",
  day: "01",
  hour: "20",
  minute: "00",
  second: "00",
  quality: "OD",
};

const TEMPLATE_TOKENS: { token: string; label: string }[] = [
  { token: "{platform}", label: "平台标识" },
  { token: "{platform_name}", label: "平台名称" },
  { token: "{anchor}", label: "主播" },
  { token: "{title}", label: "标题" },
  { token: "{remark}", label: "备注" },
  { token: "{room_id}", label: "房间 ID" },
  { token: "{session_id}", label: "会话 ID" },
  { token: "{datetime}", label: "日期时间" },
  { token: "{date}", label: "日期" },
  { token: "{time}", label: "时间" },
  { token: "{year}", label: "年" },
  { token: "{month}", label: "月" },
  { token: "{day}", label: "日" },
  { token: "{hour}", label: "时" },
  { token: "{minute}", label: "分" },
  { token: "{second}", label: "秒" },
  { token: "{quality}", label: "清晰度代码" },
];

const SCRIPT_TOKENS: { token: string; label: string }[] = [
  { token: "{file}", label: "完整路径" },
  { token: "{filename}", label: "文件名" },
  { token: "{title}", label: "标题" },
  { token: "{anchor}", label: "主播" },
  { token: "{platform}", label: "平台标识" },
  { token: "{session_id}", label: "会话 ID" },
];

type ModalKind = "ffmpeg" | "template" | "proxy" | "script" | "access" | "creds";

// 占位符示例替换为可读路径，未知占位符高亮显示
function renderTemplatePreview(template: string): ReactNode[] {
  const source = template || DEFAULT_TEMPLATE;
  const nodes: ReactNode[] = [];
  const re = /\{([a-z_]+)\}/g;
  let last = 0;
  let match: RegExpExecArray | null;
  while ((match = re.exec(source)) !== null) {
    if (match.index > last) nodes.push(source.slice(last, match.index));
    const key = match[1];
    if (key in TEMPLATE_SAMPLES) {
      nodes.push(<span key={match.index}>{TEMPLATE_SAMPLES[key]}</span>);
    } else {
      nodes.push(
        <span key={match.index} style={{ color: "var(--ant-color-warning)" }}>
          {match[0]}
        </span>,
      );
    }
    last = match.index + match[0].length;
  }
  if (last < source.length) nodes.push(source.slice(last));
  return nodes;
}

// 计算在光标处插入占位符后的文本与插入点
function insertAtCursor(value: string, token: string, el: HTMLInputElement | null) {
  if (!el) {
    const next = value + token;
    return { next, caret: next.length };
  }
  const start = el.selectionStart ?? value.length;
  const end = el.selectionEnd ?? value.length;
  return { next: value.slice(0, start) + token + value.slice(end), caret: start + token.length };
}

// 设置行：左标签与短说明（完整口径收进悬浮提示），右控件，分隔线收尾
function SettingRow({
  label,
  desc,
  tip,
  children,
}: {
  label: ReactNode;
  desc?: ReactNode;
  tip?: string;
  children: ReactNode;
}) {
  const descNode = desc ? (
    <div style={{ marginTop: 2, fontSize: 12, lineHeight: "20px", color: "var(--ant-color-text-tertiary)" }}>
      {desc}
    </div>
  ) : null;
  return (
    <Flex align="center" justify="space-between" gap={12} className="setting-row" style={{ padding: "8px 0" }}>
      <div style={{ flex: "1 1 0", minWidth: 110 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 5, fontSize: 14, lineHeight: "22px" }}>
          {label}
          {tip ? (
            <Tooltip title={tip}>
              <QuestionCircleOutlined
                style={{ fontSize: 12, color: "var(--ant-color-text-quaternary)", cursor: "help" }}
              />
            </Tooltip>
          ) : null}
        </div>
        {descNode}
      </div>
      <Flex align="center" justify="flex-end" gap={8} wrap style={{ flex: "0 1 auto", minWidth: 0 }}>
        {children}
      </Flex>
    </Flex>
  );
}

// 数值字段：固定宽度并带单位后缀，与设置行右侧对齐
function NumField({
  name,
  min,
  max,
  step,
  unit,
}: {
  name: string;
  min: number;
  max: number;
  step?: number;
  unit?: string;
}) {
  return (
    <Form.Item name={name} noStyle rules={[{ required: true, message: "必填" }]}>
      <InputNumber
        min={min}
        max={max}
        step={step}
        addonAfter={unit}
        style={{ width: unit ? 120 : 100, maxWidth: "100%" }}
      />
    </Form.Item>
  );
}

// 单选下拉字段
function SelectField({ name, options }: { name: string; options: { value: string; label: string }[] }) {
  return (
    <Form.Item name={name} noStyle>
      <Select style={SELECT_STYLE} options={options} />
    </Form.Item>
  );
}

// 开关字段
function SwitchField({ name }: { name: string }) {
  return (
    <Form.Item name={name} valuePropName="checked" noStyle>
      <Switch />
    </Form.Item>
  );
}

// 文本字段：宽度按行内容固定，失焦时由外层统一保存
function TextField({ name, placeholder, width }: { name: string; placeholder?: string; width: number }) {
  return (
    <Form.Item name={name} noStyle>
      <Input placeholder={placeholder} style={{ width, maxWidth: "100%" }} />
    </Form.Item>
  );
}

// 弹窗内的字段块：标签 + 说明 + 控件
function FieldBlock({ label, hint, children }: { label?: ReactNode; hint?: ReactNode; children?: ReactNode }) {
  return (
    <div>
      {label ? <div style={{ fontSize: 14, lineHeight: "22px" }}>{label}</div> : null}
      {hint ? <div style={HINT_STYLE}>{hint}</div> : null}
      {children}
    </div>
  );
}

// 占位符快捷插入标签
function TokenChips({
  tokens,
  onPick,
}: {
  tokens: { token: string; label: string }[];
  onPick: (token: string) => void;
}) {
  return (
    <Flex wrap gap={6} style={{ marginTop: 8 }}>
      {tokens.map((item) => (
        <Tag
          key={item.token}
          variant="outlined"
          style={{ margin: 0, cursor: "pointer", userSelect: "none" }}
          onClick={() => onPick(item.token)}
        >
          <code>{item.token}</code> {item.label}
        </Tag>
      ))}
    </Flex>
  );
}

function FfmpegModal({
  initial,
  onCancel,
  onOk,
}: {
  initial: { path: string; extra: string };
  onCancel: () => void;
  onOk: (path: string, extra: string) => void;
}) {
  const [path, setPath] = useState(initial.path);
  const [extra, setExtra] = useState(initial.extra);
  return (
    <Modal
      open
      title="编码器参数"
      width={520}
      okText="确定"
      cancelText="取消"
      onCancel={onCancel}
      onOk={() => onOk(path.trim() || "ffmpeg", extra.trim())}
    >
      <Flex vertical gap={16}>
        <FieldBlock
          label="FFmpeg 路径"
          hint="可执行文件的完整路径；保持 ffmpeg 则从系统 PATH 查找。留空保存时恢复默认值。"
        >
          <Input
            value={path}
            onChange={(e) => setPath(e.target.value)}
            placeholder="ffmpeg"
            style={{ fontFamily: CODE_FONT }}
          />
        </FieldBlock>
        <FieldBlock
          label="附加输出参数"
          hint="追加到输出参数之后，例如 -bsf:a aac_adtstoasc。参数有误会导致对应分段录制失败；FLV 直连下载时不生效。"
        >
          <Input
            value={extra}
            onChange={(e) => setExtra(e.target.value)}
            placeholder="例如 -bsf:a aac_adtstoasc"
            style={{ fontFamily: CODE_FONT }}
          />
        </FieldBlock>
      </Flex>
    </Modal>
  );
}

function TemplateModal({
  initial,
  onCancel,
  onOk,
}: {
  initial: string;
  onCancel: () => void;
  onOk: (template: string) => void;
}) {
  const [template, setTemplate] = useState(initial || DEFAULT_TEMPLATE);
  const inputRef = useRef<InputRef>(null);
  const insert = (token: string) => {
    const el = inputRef.current?.input ?? null;
    const { next, caret } = insertAtCursor(template, token, el);
    setTemplate(next);
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(caret, caret);
    });
  };
  return (
    <Modal
      open
      title="保存路径模板"
      width={560}
      okText="确定"
      cancelText="取消"
      onCancel={onCancel}
      onOk={() => onOk(template.trim() || DEFAULT_TEMPLATE)}
    >
      <Flex vertical gap={16}>
        <div>
          <Flex justify="space-between" align="center">
            <span style={{ fontSize: 14, lineHeight: "22px" }}>路径模板</span>
            <Button
              type="link"
              size="small"
              style={{ padding: 0, height: "auto" }}
              onClick={() => {
                setTemplate(DEFAULT_TEMPLATE);
                inputRef.current?.focus();
              }}
            >
              恢复默认
            </Button>
          </Flex>
          <div style={HINT_STYLE}>
            以 / 分隔各级目录，最后一段为文件名（不含扩展名）。同名文件已存在时自动追加序号，点击占位符插入到光标处。
          </div>
          <Input
            ref={inputRef}
            value={template}
            onChange={(e) => setTemplate(e.target.value)}
            style={{ fontFamily: CODE_FONT }}
          />
          <TokenChips tokens={TEMPLATE_TOKENS} onPick={insert} />
        </div>
        <FieldBlock label="路径预览" hint="示例数据下的生成路径（扩展名按录制格式自动追加）：">
          <div
            style={{
              minHeight: 34,
              padding: "6px 10px",
              border: "1px solid var(--ant-color-border)",
              borderRadius: 6,
              fontFamily: CODE_FONT,
              fontSize: 12,
              lineHeight: "22px",
              wordBreak: "break-all",
            }}
          >
            {renderTemplatePreview(template)}
          </div>
        </FieldBlock>
      </Flex>
    </Modal>
  );
}

function ProxyModal({
  initial,
  platforms,
  onCancel,
  onOk,
}: {
  initial: string[];
  platforms: PlatformInfo[];
  onCancel: () => void;
  onOk: (keys: string[]) => void;
}) {
  const [selected, setSelected] = useState<string[]>(initial);
  const [query, setQuery] = useState("");
  const keyword = query.trim().toLowerCase();
  const visible = platforms.filter(
    (p) => !keyword || p.name.toLowerCase().includes(keyword) || p.key.toLowerCase().includes(keyword),
  );
  const toggle = (key: string, checked: boolean) => {
    setSelected((prev) => (checked ? [...prev, key] : prev.filter((k) => k !== key)));
  };
  return (
    <Modal
      open
      title="代理录制平台"
      width={540}
      okText="确定"
      cancelText="取消"
      onCancel={onCancel}
      onOk={() => onOk(platforms.filter((p) => selected.includes(p.key)).map((p) => p.key))}
    >
      <FieldBlock hint="勾选的平台在录制拉流时经由「代理地址」连接，未勾选的平台直连拉流。需已填写代理地址；此处不影响开播检测与流地址解析。">
        <Flex align="center" gap={10} style={{ marginBottom: 8 }}>
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索平台名称或标识"
            allowClear
            style={{ flex: "1 1 auto", minWidth: 0 }}
          />
          <span style={{ fontSize: 12, color: "var(--ant-color-text-tertiary)", whiteSpace: "nowrap" }}>
            已选 {selected.length} / {platforms.length}
          </span>
          <Button
            type="link"
            size="small"
            style={{ padding: 0 }}
            onClick={() => setSelected(platforms.map((p) => p.key))}
          >
            全选
          </Button>
          <Button type="link" size="small" style={{ padding: 0 }} onClick={() => setSelected([])}>
            清空
          </Button>
        </Flex>
        <div
          style={{
            maxHeight: 320,
            overflowY: "auto",
            border: "1px solid var(--ant-color-border)",
            borderRadius: 6,
            padding: "4px 0",
          }}
        >
          {visible.map((p) => (
            <div key={p.key} style={{ display: "flex", alignItems: "center", gap: 8, padding: "4px 12px" }}>
              <Checkbox
                checked={selected.includes(p.key)}
                onChange={(e) => toggle(p.key, e.target.checked)}
              >
                <span>{p.name}</span>
              </Checkbox>
              {p.deprecated ? (
                <Tag color="warning" style={{ margin: 0 }}>
                  停更
                </Tag>
              ) : null}
              <span style={{ marginLeft: "auto", fontSize: 12, color: "var(--ant-color-text-tertiary)" }}>
                {p.key}
              </span>
            </div>
          ))}
          {visible.length === 0 ? (
            <div style={{ padding: "16px 0", textAlign: "center", color: "var(--ant-color-text-tertiary)" }}>
              无匹配平台
            </div>
          ) : null}
        </div>
      </FieldBlock>
    </Modal>
  );
}

function ScriptModal({
  initial,
  onCancel,
  onOk,
}: {
  initial: { enabled: boolean; cmd: string };
  onCancel: () => void;
  onOk: (enabled: boolean, cmd: string) => void;
}) {
  const { message } = AntApp.useApp();
  const [enabled, setEnabled] = useState(initial.enabled);
  const [cmd, setCmd] = useState(initial.cmd);
  const inputRef = useRef<InputRef>(null);
  const insert = (token: string) => {
    const el = inputRef.current?.input ?? null;
    const { next, caret } = insertAtCursor(cmd, token, el);
    setCmd(next);
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(caret, caret);
    });
  };
  const handleOk = () => {
    const command = cmd.trim();
    if (enabled && !command) {
      message.error("启用录后脚本后，请填写执行命令");
      return;
    }
    onOk(enabled, command);
  };
  return (
    <Modal open title="录后脚本" width={560} okText="确定" cancelText="取消" onCancel={onCancel} onOk={handleOk}>
      <Flex vertical gap={16}>
        <FieldBlock
          label={
            <Flex justify="space-between" align="center">
              <span>启用录后脚本</span>
              <Switch checked={enabled} onChange={setEnabled} />
            </Flex>
          }
          hint="仅对正常完成的分段执行，异常中断的分段不触发；脚本在后台运行，不阻塞下一段录制。"
        />
        <FieldBlock label="执行命令" hint="通过系统命令行执行，超时 600 秒自动终止。点击占位符插入到光标处。">
          <Input
            ref={inputRef}
            value={cmd}
            onChange={(e) => setCmd(e.target.value)}
            placeholder='python D:/scripts/after.py "{file}"'
            style={{ fontFamily: CODE_FONT }}
          />
          <TokenChips tokens={SCRIPT_TOKENS} onPick={insert} />
        </FieldBlock>
      </Flex>
    </Modal>
  );
}

function AccessModal({
  initial,
  onCancel,
  onOk,
}: {
  initial: { token: string; origins: string[] };
  onCancel: () => void;
  onOk: (token: string, origins: string[]) => void;
}) {
  const { message } = AntApp.useApp();
  const [token, setToken] = useState(initial.token);
  const [origins, setOrigins] = useState<string[]>(initial.origins);
  const [draft, setDraft] = useState("");
  const addDraft = () => {
    const items = draft
      .split(/[\s,，]+/)
      .map((item) => item.trim().replace(/\/+$/, ""))
      .filter(Boolean);
    if (!items.length) return;
    setOrigins((prev) => {
      const next = [...prev];
      items.forEach((item) => {
        if (!next.includes(item)) next.push(item);
      });
      return next;
    });
    setDraft("");
  };
  const handleOk = () => {
    if (!origins.every((item) => /^https?:\/\/[^/\s]+$/.test(item))) {
      message.error("来源需为完整地址（协议 + 域名 + 端口），例如 https://example.com");
      return;
    }
    onOk(token.trim(), origins);
  };
  return (
    <Modal
      open
      title="访问控制"
      width={520}
      okText="确定"
      cancelText="取消"
      onCancel={onCancel}
      onOk={handleOk}
    >
      <Flex vertical gap={16}>
        <FieldBlock
          label="访问令牌"
          hint="启用后接口与 WebSocket 请求均需携带令牌（Bearer 请求头或 token 参数）。保存后本页面自动更新本地凭证，其他设备需重新填写。留空表示不启用鉴权。"
        >
          <Input.Password
            value={token}
            onChange={(e) => setToken(e.target.value)}
            placeholder="留空不启用"
            autoComplete="new-password"
          />
        </FieldBlock>
        <FieldBlock
          label="允许来源"
          hint="浏览器跨域调用本服务时需匹配的站点来源（协议 + 域名 + 端口），按回车添加，保存时自动去重。本机回环地址默认允许。"
        >
          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              alignItems: "center",
              gap: 6,
              minHeight: 32,
              padding: "4px 8px",
              border: "1px solid var(--ant-color-border)",
              borderRadius: 6,
            }}
          >
            {origins.map((item) => (
              <Tag
                key={item}
                closable
                onClose={() => setOrigins((prev) => prev.filter((o) => o !== item))}
                style={{ margin: 0 }}
              >
                {item}
              </Tag>
            ))}
            <input
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  addDraft();
                }
              }}
              placeholder={origins.length ? "" : "例如 https://example.com"}
              style={{
                flex: "1 1 160px",
                minWidth: 120,
                height: 24,
                border: 0,
                outline: "none",
                background: "transparent",
                color: "var(--ant-color-text)",
                fontFamily: "inherit",
                fontSize: 14,
              }}
            />
          </div>
        </FieldBlock>
      </Flex>
    </Modal>
  );
}

function CredsModal({
  initial,
  platforms,
  onCancel,
  onOk,
}: {
  initial: CredRow[];
  platforms: PlatformInfo[];
  onCancel: () => void;
  onOk: (rows: CredRow[]) => void;
}) {
  const { message } = AntApp.useApp();
  const [rows, setRows] = useState<CredRow[]>(initial);
  const addRow = () => {
    const used = new Set(rows.map((r) => r.platform));
    const next = platforms.find((p) => !used.has(p.key)) ?? platforms[0];
    setRows([...rows, { platform: next?.key ?? "", cookie: "" }]);
  };
  const columns: ColumnsType<CredRow> = [
    {
      title: "平台",
      dataIndex: "platform",
      width: 160,
      render: (_, record, index) => (
        <Select
          showSearch
          optionFilterProp="label"
          style={{ width: "100%" }}
          placeholder="选择平台"
          value={record.platform || undefined}
          options={platforms
            .filter((p) => p.key === record.platform || !rows.some((r) => r.platform === p.key))
            .map((p) => ({ value: p.key, label: p.name }))}
          onChange={(v) => setRows(rows.map((r, i) => (i === index ? { ...r, platform: v } : r)))}
        />
      ),
    },
    {
      title: "Cookie",
      dataIndex: "cookie",
      render: (_, record, index) => (
        <Input.TextArea
          autoSize={{ minRows: 1, maxRows: 4 }}
          placeholder="粘贴该平台的 Cookie"
          value={record.cookie}
          onChange={(e) =>
            setRows(rows.map((r, i) => (i === index ? { ...r, cookie: e.target.value } : r)))
          }
        />
      ),
    },
    {
      title: "操作",
      width: 64,
      render: (_, __, index) => (
        <Button type="link" danger size="small" onClick={() => setRows(rows.filter((_, i) => i !== index))}>
          删除
        </Button>
      ),
    },
  ];
  const handleOk = () => {
    const filled = rows
      .map((r) => ({ platform: r.platform, cookie: r.cookie.trim() }))
      .filter((r) => r.cookie !== "");
    const keys = filled.map((r) => r.platform);
    if (new Set(keys).size !== keys.length) {
      message.error("同一平台只能保留一行凭证");
      return;
    }
    onOk(filled);
  };
  return (
    <Modal
      open
      title="平台登录凭证"
      width={640}
      okText="确定"
      cancelText="取消"
      onCancel={onCancel}
      onOk={handleOk}
    >
      <FieldBlock hint="房间未单独设置 Cookie 时生效；空 Cookie 不保存。">
        <Table<CredRow>
          size="small"
          rowKey={(_, index) => String(index)}
          dataSource={rows}
          pagination={false}
          columns={columns}
          locale={{ emptyText: "暂无平台凭证" }}
          footer={() => (
            <Button
              type="text"
              icon={<PlusOutlined />}
              block
              onClick={addRow}
              style={{ color: "var(--ant-color-primary)" }}
            >
              添加一行
            </Button>
          )}
        />
      </FieldBlock>
    </Modal>
  );
}

export default function SettingsPage() {
  const { message } = AntApp.useApp();
  const { data, isLoading } = useSettings();
  const { data: platforms } = usePlatforms();
  const save = useSettingsMutation();
  const [form] = Form.useForm();
  const quality = Form.useWatch("quality", form);
  const checkInterval = Form.useWatch("check_interval", form);
  const ffmpegPath = Form.useWatch("ffmpeg_path", form);
  const ffmpegExtra = Form.useWatch("ffmpeg_extra_args", form);
  const fileTemplate = Form.useWatch("file_template", form);
  const proxyRaw = Form.useWatch("proxy_record_platforms", form);
  const scriptEnabled = Form.useWatch("run_script_after", form);
  const scriptCmd = Form.useWatch("script_after_cmd", form);
  const accessToken = Form.useWatch("access_token", form);
  const originsRaw = Form.useWatch("allowed_origins", form);
  const credentialsRaw = Form.useWatch("platform_credentials", form);
  const creds = useMemo(() => parseCreds(credentialsRaw), [credentialsRaw]);
  const pendingRef = useRef<Record<string, unknown>>({});
  const [customInterval, setCustomInterval] = useState(false);
  const [modal, setModal] = useState<ModalKind | null>(null);

  useEffect(() => {
    if (data) {
      const { proxy_record_platforms, output_format, allowed_origins, ...rest } = data.settings;
      form.setFieldsValue({
        ...rest,
        allowed_origins: Array.isArray(allowed_origins) ? allowed_origins.join("\n") : "",
        // 兼容旧版本：录制格式曾可存 “audio”，迁移为清晰度“仅音频”
        quality: output_format === "audio" ? "audio" : data.settings.quality,
        output_format: output_format === "audio" ? "auto" : output_format,
        proxy_record_platforms: String(proxy_record_platforms ?? ""),
      });
    }
  }, [data, form]);

  // force=true 时无条件保存（用于失焦/弹窗确认等未走 onValuesChange 的场景）
  const flushAutoSave = (force = false) => {
    if (!force) {
      const pending = pendingRef.current;
      pendingRef.current = {};
      if (!Object.keys(pending).length) return;
    } else {
      pendingRef.current = {};
    }

    const values = form.getFieldsValue(true);
    const payload: Record<string, string | number | boolean | string[]> = { ...values };
    // 来源每行一条，拆成列表交给服务端归一与协议校验
    if (typeof values.allowed_origins === "string") {
      payload.allowed_origins = values.allowed_origins
        .split("\n")
        .map((s: string) => s.trim())
        .filter(Boolean);
    }
    save.mutate(payload, {
      // 令牌保存成功后同步本地连接凭据，避免下一请求 401 被登出
      onSuccess: () => {
        if (typeof values.access_token === "string") {
          applyLocalToken(values.access_token.trim());
        }
      },
      onError: (err) => message.error((err as Error).message),
    });
  };

  // antd onValuesChange 第一参数才是本次变更字段（第二参数是全部表单值，不能用它判断）
  const handleValuesChange = (changedValues: Record<string, unknown>) => {
    Object.assign(pendingRef.current, changedValues);
    // 文本/数字输入不逐字保存，失去焦点时统一保存；开关/下拉等即时保存
    const immediate = Object.keys(changedValues).some((k) => !TEXT_FIELDS.has(k));
    if (immediate) flushAutoSave();
  };

  const isAudio = quality === "audio";
  const intervalPreset = INTERVAL_PRESETS.includes(Number(checkInterval));
  const showIntervalInput = customInterval || !intervalPreset;
  const intervalValue = intervalPreset && !customInterval ? String(Number(checkInterval)) : "custom";

  const platformList = platforms ?? [];
  const proxyPlatforms = String(proxyRaw ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const template = String(fileTemplate ?? "") || DEFAULT_TEMPLATE;
  const ffmpegSummary = [
    String(ffmpegPath ?? "") || "ffmpeg",
    String(ffmpegExtra ?? "").trim(),
  ]
    .filter(Boolean)
    .join(" · ");
  const accessTokenValue = String(accessToken ?? "");
  const origins = String(originsRaw ?? "")
    .split("\n")
    .map((s) => s.trim())
    .filter(Boolean);
  const accessSummary = `${accessTokenValue.trim() ? "令牌已启用" : "未启用令牌"} · ${
    origins.length ? `${origins.length} 个来源` : "仅本机回环"
  }`;
  const credsSummary = creds.length ? `${creds.length} 个平台` : "未配置";
  const scriptSummary = scriptEnabled ? "已启用" : "未启用";

  const saveStatus = save.isPending ? (
    <Typography.Text type="secondary">保存中…</Typography.Text>
  ) : save.isError ? (
    <Typography.Text type="danger">保存失败</Typography.Text>
  ) : save.isSuccess ? (
    <Tag color="success" style={{ margin: 0 }}>
      已自动保存
    </Tag>
  ) : null;

  return (
    <Flex vertical gap={16}>
      <Flex justify="flex-end" align="center" gap={8} style={{ minHeight: 24 }}>
        {saveStatus}
      </Flex>

      <Form
        form={form}
        layout="vertical"
        initialValues={{ port: 5477, output_format: "auto", quality: "OD", check_interval: 60 }}
        onValuesChange={handleValuesChange}
        onBlur={() => flushAutoSave()}
      >
        {/* 弹窗编辑的字段用隐藏项注册到表单，保证摘要、监听与保存都能拿到值 */}
        <Form.Item name="platform_credentials" hidden>
          <Input />
        </Form.Item>
        <Form.Item name="allowed_origins" hidden>
          <Input />
        </Form.Item>
        <Form.Item name="proxy_record_platforms" hidden>
          <Input />
        </Form.Item>
        <Form.Item name="ffmpeg_path" hidden>
          <Input />
        </Form.Item>
        <Form.Item name="ffmpeg_extra_args" hidden>
          <Input />
        </Form.Item>
        <Form.Item name="file_template" hidden>
          <Input />
        </Form.Item>
        <Form.Item name="script_after_cmd" hidden>
          <Input />
        </Form.Item>
        <Form.Item name="access_token" hidden>
          <Input />
        </Form.Item>
        <Form.Item name="run_script_after" hidden valuePropName="checked">
          <Switch />
        </Form.Item>

        <div className="settings-grid">
          <Card
            title={<CardTitle icon={<ClockCircleOutlined />}>录制会话</CardTitle>}
            styles={CARD_STYLES}
            loading={isLoading}
          >
            <SettingRow
              label="检测间隔"
              desc="未开播时的检测周期，含 ±15% 随机浮动"
              tip={CHECK_INTERVAL_TIP}
            >
              <Segmented
                value={intervalValue}
                options={[
                  { value: "60", label: "60 秒" },
                  { value: "120", label: "120 秒" },
                  { value: "300", label: "300 秒" },
                  { value: "custom", label: "自定义" },
                ]}
                onChange={(v) => {
                  if (v === "custom") {
                    setCustomInterval(true);
                    return;
                  }
                  setCustomInterval(false);
                  form.setFieldsValue({ check_interval: Number(v) });
                  flushAutoSave(true);
                }}
              />
              {showIntervalInput ? <NumField name="check_interval" min={10} max={3600} unit="秒" /> : null}
            </SettingRow>
            <SettingRow
              label="下播确认延迟"
              desc="下播后的复核等待时间，0 表示立即结束"
              tip={END_CONFIRM_TIP}
            >
              <NumField name="end_confirm_delay" min={0} max={600} unit="秒" />
            </SettingRow>
            <SettingRow
              label="重试间隔上限"
              desc="失败后重试间隔的上限，间隔自 5 秒起翻倍"
              tip={RECONNECT_TIP}
            >
              <NumField name="reconnect_backoff_max" min={0} max={3600} unit="秒" />
            </SettingRow>
            <SettingRow
              label="连续失败上限"
              desc="连续失败达到此次数后结束本次会话"
              tip={MAX_FAILURES_TIP}
            >
              <NumField name="max_consecutive_failures" min={1} max={100} unit="次" />
            </SettingRow>
            <SettingRow label="全局最大并发" desc="全部平台同时录制的总路数上限，0 表示不限制">
              <NumField name="max_concurrent" min={0} max={100} unit="路" />
            </SettingRow>
            <SettingRow label="单平台最大并发" desc="同一平台同时录制的路数上限，0 表示不限制">
              <NumField name="max_concurrent_per_platform" min={0} max={100} unit="路" />
            </SettingRow>
          </Card>

          <Card
            title={<CardTitle icon={<VideoCameraOutlined />}>画质与格式</CardTitle>}
            styles={CARD_STYLES}
            loading={isLoading}
          >
            <SettingRow label="录制清晰度" desc="新建房间的默认清晰度，不可用时自动降级">
              <SelectField
                name="quality"
                options={Object.entries(QUALITY_LABELS).map(([value, label]) => ({ value, label }))}
              />
            </SettingRow>
            <SettingRow
              label="录制格式"
              desc={isAudio ? "仅音频模式下由音频格式决定封装" : "跟随流后缀封装，或固定为 MKV"}
            >
              <Form.Item name="output_format" noStyle>
                <Segmented
                  disabled={isAudio}
                  options={[
                    { value: "auto", label: "自动" },
                    { value: "mkv", label: "MKV" },
                  ]}
                />
              </Form.Item>
            </SettingRow>
            <SettingRow
              label="音频格式"
              tip={AUDIO_FORMAT_TIP}
              desc={
                isAudio
                  ? "自动 / M4A 为 .m4a，AAC 为 .aac，MP3 为 .mp3"
                  : "自动复制源音轨，AAC 与 MP3 实时转码"
              }
            >
              <Form.Item name="audio_format" noStyle>
                <Segmented
                  options={[
                    { value: "auto", label: "自动" },
                    { value: "aac", label: "AAC" },
                    { value: "m4a", label: "M4A" },
                    { value: "mp3", label: "MP3" },
                  ]}
                />
              </Form.Item>
            </SettingRow>
            <SettingRow label="拉流协议" desc="多协议流地址并存时的优先选用协议">
              <Form.Item name="stream_type" noStyle>
                <Segmented
                  options={[
                    { value: "auto", label: "自动" },
                    { value: "flv", label: "FLV" },
                    { value: "hls", label: "HLS" },
                  ]}
                />
              </Form.Item>
            </SettingRow>
            <SettingRow label="编码器设置" desc="FFmpeg 可执行文件与附加输出参数">
              <span style={SUM_STYLE}>{ffmpegSummary}</span>
              <Button size="small" style={{ flex: "none" }} onClick={() => setModal("ffmpeg")}>
                编辑
              </Button>
            </SettingRow>
          </Card>

          <Card
            title={<CardTitle icon={<FolderOutlined />}>保存与限制</CardTitle>}
            styles={CARD_STYLES}
            loading={isLoading}
          >
            <SettingRow
              label="录制保存目录"
              desc="留空使用 data/recordings"
              tip={`留空则使用默认目录；当前生效：${data?.record_dir ?? "data/recordings"}`}
            >
              <TextField name="record_dir" placeholder="留空使用默认目录" width={250} />
            </SettingRow>
            <SettingRow label="保存路径模板" desc="子目录与文件命名规则">
              <span style={SUM_CODE_STYLE} title={template}>
                {template}
              </span>
              <Button size="small" style={{ flex: "none" }} onClick={() => setModal("template")}>
                编辑
              </Button>
            </SettingRow>
            <SettingRow label="分段录制" desc="分段时长，0 表示不分段" tip={SEGMENT_TIP}>
              <NumField name="segment_seconds" min={0} max={86400} unit="秒" />
            </SettingRow>
            <SettingRow
              label="单场最大时长"
              desc="单场累计录制上限，0 表示不限制"
              tip={MAX_SESSION_TIP}
            >
              <NumField name="max_session_hours" min={0} max={720} unit="小时" />
            </SettingRow>
            <SettingRow
              label="磁盘剩余阈值"
              desc="剩余空间不足时暂缓写入，0 表示不检查"
              tip={DISK_TIP}
            >
              <NumField name="min_free_disk_gb" min={0} max={1024} step={0.1} unit="GB" />
            </SettingRow>
            <SettingRow
              label="文件保留天数"
              desc="自动清理超期磁盘文件，0 表示永久保留"
              tip={RETENTION_TIP}
            >
              <NumField name="retention_days" min={0} max={3650} unit="天" />
            </SettingRow>
          </Card>

          <Card
            title={<CardTitle icon={<GlobalOutlined />}>网络与拉流</CardTitle>}
            styles={CARD_STYLES}
            loading={isLoading}
          >
            <SettingRow label="FLV 直连下载" desc="FLV 流不经 FFmpeg 直接写入，延迟更低" tip={FLV_TIP}>
              <SwitchField name="flv_direct_download" />
            </SettingRow>
            <SettingRow label="强制 HTTPS" desc="拉流前将 HTTP 流地址改写为 HTTPS">
              <SwitchField name="force_https" />
            </SettingRow>
            <SettingRow label="代理地址" desc="检测与流解析使用的代理，留空表示直连">
              <TextField name="proxy_addr" placeholder="http://127.0.0.1:7890" width={250} />
            </SettingRow>
            <SettingRow label="代理录制平台" desc="拉流需经过代理的平台范围">
              <span style={SUM_STYLE}>
                {proxyPlatforms.length ? `${proxyPlatforms.length} 个平台` : "直连（无代理平台）"}
              </span>
              <Button size="small" style={{ flex: "none" }} onClick={() => setModal("proxy")}>
                编辑
              </Button>
            </SettingRow>
            <SettingRow
              label="GQL 反代端点"
              desc="Twitch 接口请求地址改写，留空使用官方"
              tip={GQL_TIP}
            >
              <TextField name="gql_endpoint" placeholder="https://example.com/gql" width={250} />
            </SettingRow>
          </Card>

          <Card
            title={<CardTitle icon={<BellOutlined />}>后处理与通知</CardTitle>}
            styles={CARD_STYLES}
            loading={isLoading}
          >
            <SettingRow label="生成时间字幕" desc="按分段生成同名 SRT 时间字幕" tip={SUBTITLE_TIP}>
              <SwitchField name="write_time_subtitle" />
            </SettingRow>
            <SettingRow label="录后脚本" desc="分段正常结束后执行自定义命令">
              <span style={SUM_STYLE}>{scriptSummary}</span>
              <Button size="small" style={{ flex: "none" }} onClick={() => setModal("script")}>
                编辑
              </Button>
            </SettingRow>
            <SettingRow label="Webhook 通知" desc="会话开始与结束时发送 POST 回调">
              <TextField name="webhook_url" placeholder="https://example.com/webhook" width={230} />
            </SettingRow>
          </Card>

          <Card
            title={<CardTitle icon={<LockOutlined />}>服务与凭证</CardTitle>}
            styles={CARD_STYLES}
            loading={isLoading}
          >
            <SettingRow
              label={
                <>
                  <span>服务端口</span>
                  <Tag color="warning" variant="filled" style={{ margin: 0, fontSize: 11, lineHeight: "16px" }}>
                    需重启
                  </Tag>
                </>
              }
              desc="面板与接口监听端口，重启后生效"
            >
              <NumField name="port" min={1} max={65535} />
            </SettingRow>
            <SettingRow label="访问控制" desc="接口鉴权令牌与跨域来源白名单">
              <span style={SUM_STYLE}>{accessSummary}</span>
              <Button size="small" style={{ flex: "none" }} onClick={() => setModal("access")}>
                配置
              </Button>
            </SettingRow>
            <SettingRow label="平台登录凭证" desc="未单独设置 Cookie 时的默认凭证">
              <span style={SUM_STYLE}>{credsSummary}</span>
              <Button size="small" style={{ flex: "none" }} onClick={() => setModal("creds")}>
                编辑
              </Button>
            </SettingRow>
          </Card>
        </div>
      </Form>

      {modal === "ffmpeg" && (
        <FfmpegModal
          initial={{
            path: String(ffmpegPath ?? "") || "ffmpeg",
            extra: String(ffmpegExtra ?? ""),
          }}
          onCancel={() => setModal(null)}
          onOk={(path, extra) => {
            form.setFieldsValue({ ffmpeg_path: path, ffmpeg_extra_args: extra });
            setModal(null);
            flushAutoSave(true);
          }}
        />
      )}
      {modal === "template" && (
        <TemplateModal
          initial={template}
          onCancel={() => setModal(null)}
          onOk={(next) => {
            form.setFieldsValue({ file_template: next });
            setModal(null);
            flushAutoSave(true);
          }}
        />
      )}
      {modal === "proxy" && (
        <ProxyModal
          initial={proxyPlatforms}
          platforms={platformList}
          onCancel={() => setModal(null)}
          onOk={(keys) => {
            form.setFieldsValue({ proxy_record_platforms: keys.join(",") });
            setModal(null);
            flushAutoSave(true);
          }}
        />
      )}
      {modal === "script" && (
        <ScriptModal
          initial={{ enabled: Boolean(scriptEnabled), cmd: String(scriptCmd ?? "") }}
          onCancel={() => setModal(null)}
          onOk={(enabled, cmd) => {
            form.setFieldsValue({ run_script_after: enabled, script_after_cmd: cmd });
            setModal(null);
            flushAutoSave(true);
          }}
        />
      )}
      {modal === "access" && (
        <AccessModal
          initial={{ token: accessTokenValue, origins }}
          onCancel={() => setModal(null)}
          onOk={(token, list) => {
            form.setFieldsValue({ access_token: token, allowed_origins: list.join("\n") });
            setModal(null);
            flushAutoSave(true);
          }}
        />
      )}
      {modal === "creds" && (
        <CredsModal
          initial={creds}
          platforms={platformList}
          onCancel={() => setModal(null)}
          onOk={(rows) => {
            form.setFieldsValue({ platform_credentials: JSON.stringify(rows) });
            setModal(null);
            flushAutoSave(true);
          }}
        />
      )}
    </Flex>
  );
}
