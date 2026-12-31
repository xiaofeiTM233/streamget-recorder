"use client";

import {
  App as AntApp,
  Button,
  Card,
  Flex,
  Form,
  Input,
  InputNumber,
  Radio,
  Select,
  Space,
  Switch,
  Table,
  Tag,
  Tooltip,
  Typography,
} from "antd";
import {
  GlobalOutlined,
  LockOutlined,
  PlusOutlined,
  TeamOutlined,
  ThunderboltOutlined,
  ToolOutlined,
  VideoCameraOutlined,
} from "@ant-design/icons";
import { useEffect, useMemo, useRef, type ReactNode } from "react";
import type { ColumnsType } from "antd/es/table";
import { CARD_STYLES, CardTitle } from "@/components/CardTitle";
import { usePlatforms, useSettings, useSettingsMutation, useSummary } from "@/lib/api";
import { applyLocalToken } from "@/lib/connection";
import { QUALITY_LABELS } from "@/lib/types";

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

const RECONNECT_TIP =
  "失败后重试间隔按 5/10/20/40… 指数增长，此值为上限。" +
  "注意它只是上限：前 3 次固定 5/10/20 秒，不受此值影响。" +
  "值越大，一次会话能扛住的接口故障时长越长（配合“连续失败上限”计算）；" +
  "值过小会让相邻两次重试挨得太近，加重平台风控，0 = 不额外等待。";

const GQL_TIP =
  "自建反向代理的完整请求地址，非空时发往 gql.twitch.tv 的请求整体改写到此地址。" +
  "该请求是否走代理由“代理地址”统一决定，具体路由自行配置。" +
  "端点用你自己域名的正常证书即可，无需把 hosts 指向反代 IP。留空 = 直连官方。" +
  "只影响接口调用，拉流仍走 usher/CDN 与“代理录制平台”的设置。";

const FILE_TEMPLATE_TIP =
  "最后一段是文件名主干。占位符：{platform} 平台、{platform_name} 平台中文名、{anchor} 主播、{title} 标题、" +
  "{remark} 备注、{room_id} 房间ID、{session_id} 会话ID、{datetime} 日期_时间、" +
  "{date} {time} {year} {month} {day} {hour} {minute} {second} 时间分量、{quality} 清晰度";

const SCRIPT_TIP =
  "占位符：{file} 完整路径、{filename}、{title}、{anchor}、{platform}、{session_id}";

// 卡片右上角的灰色辅助说明
function CardHint({ children }: { children: ReactNode }) {
  return <Typography.Text style={{ fontSize: 12, color: "var(--ant-color-text-tertiary)" }}>{children}</Typography.Text>;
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
    <div style={{ fontSize: 12, lineHeight: "16px", color: "var(--ant-color-text-tertiary)" }}>{desc}</div>
  ) : null;
  return (
    <Flex align="center" justify="space-between" gap={12} className="setting-row" style={{ padding: "7px 0" }}>
      <div style={{ flex: "0 0 auto", minWidth: 120 }}>
        <div style={{ fontSize: 14, lineHeight: "22px" }}>{label}</div>
        {tip ? <Tooltip title={tip}>{descNode}</Tooltip> : descNode}
      </div>
      <Flex align="center" justify="flex-end" gap={8} wrap style={{ flex: 1, minWidth: 0 }}>
        {children}
      </Flex>
    </Flex>
  );
}

// 数值字段：固定宽度并带单位后缀，与设置行右侧对齐
function NumField({ name, min, max, unit }: { name: string; min: number; max: number; unit?: string }) {
  return (
    <Form.Item name={name} noStyle rules={[{ required: true, message: "必填" }]}>
      <InputNumber min={min} max={max} addonAfter={unit} style={{ width: unit ? 120 : 100 }} />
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

// 文本字段：填满设置行右侧剩余宽度，失焦时由外层统一保存
function TextField({ name, placeholder }: { name: string; placeholder?: string }) {
  return (
    <Form.Item name={name} noStyle>
      <Input placeholder={placeholder} style={{ flex: "1 1 0", minWidth: 0 }} />
    </Form.Item>
  );
}

export default function SettingsPage() {
  const { message } = AntApp.useApp();
  const { data, isLoading } = useSettings();
  const { data: summary } = useSummary();
  const { data: platforms } = usePlatforms();
  const save = useSettingsMutation();
  const [form] = Form.useForm();
  const quality = Form.useWatch("quality", form);
  const pendingRef = useRef<Record<string, unknown>>({});
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // 凭证表数据直接由表单字段派生，避免在加载数据的 effect 里同步 setState
  const credentialsRaw = Form.useWatch("platform_credentials", form);
  const creds = useMemo(() => parseCreds(credentialsRaw), [credentialsRaw]);

  useEffect(() => {
    if (data) {
      const { proxy_record_platforms, output_format, allowed_origins, ...rest } = data.settings;
      form.setFieldsValue({
        ...rest,
        allowed_origins: Array.isArray(allowed_origins) ? allowed_origins.join("\n") : "",
        // 兼容旧版本：录制格式曾可存 “audio”，迁移为清晰度“仅音频”
        quality: output_format === "audio" ? "audio" : data.settings.quality,
        output_format: output_format === "audio" ? "auto" : output_format,
        proxy_record_platforms: String(proxy_record_platforms ?? "").split(",").filter(Boolean),
      });
    }
  }, [data, form]);

  // 更新凭证表：同步进表单；选择/删除即时保存（immediate=true），文本输入在失焦时保存
  const updateCreds = (rows: CredRow[], immediate = true) => {
    form.setFieldsValue({ platform_credentials: JSON.stringify(rows) });
    if (immediate) {
      flushAutoSave(true);
    }
  };

  // force=true 时无条件保存（用于失焦/凭证表等未走 onValuesChange 的场景）
  const flushAutoSave = (force = false) => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (force) {
      pendingRef.current = {};
    } else {
      const pending = pendingRef.current;
      pendingRef.current = {};
      if (!Object.keys(pending).length) return;
    }

    const values = form.getFieldsValue();
    const payload: Record<string, string | number | boolean | string[]> = { ...values };
    if (Array.isArray(values.proxy_record_platforms)) {
      payload.proxy_record_platforms = values.proxy_record_platforms.join(",");
    }
    // 来源每行一条，拆成列表交给服务端归一与协议校验
    if (typeof values.allowed_origins === "string") {
      payload.allowed_origins = values.allowed_origins.split("\n");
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

  const platformOptions = (platforms ?? []).map((p) => ({ value: p.key, label: p.name }));

  const credColumns: ColumnsType<CredRow> = [
    {
      title: "平台",
      width: 140,
      dataIndex: "platform",
      render: (_, record, index) => (
        <Select
          showSearch
          optionFilterProp="label"
          style={{ width: "100%" }}
          placeholder="选择平台"
          value={record.platform || undefined}
          options={(platforms ?? [])
            .filter((p) => p.key === record.platform || !creds.some((r) => r.platform === p.key))
            .map((p) => ({ value: p.key, label: p.name }))}
          onChange={(v) => updateCreds(creds.map((r, i) => (i === index ? { ...r, platform: v } : r)))}
        />
      ),
    },
    {
      title: "Cookie",
      dataIndex: "cookie",
      render: (_, record, index) => (
        <Input.TextArea
          autoSize={{ minRows: 1, maxRows: 4 }}
          placeholder="粘贴该平台的 Cookie（选填）"
          value={record.cookie}
          onChange={(e) =>
            updateCreds(
              creds.map((r, i) => (i === index ? { ...r, cookie: e.target.value } : r)),
              false,
            )
          }
          onBlur={() => flushAutoSave(true)}
        />
      ),
    },
    {
      title: "操作",
      width: 70,
      render: (_, __, index) => (
        <Button
          type="link"
          danger
          size="small"
          onClick={() => updateCreds(creds.filter((_, i) => i !== index))}
        >
          删除
        </Button>
      ),
    },
  ];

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
      <Flex justify="space-between" align="center" gap={8} style={{ minHeight: 24 }}>
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          开关与下拉即时保存，文本与数值在失去焦点后保存
        </Typography.Text>
        {saveStatus}
      </Flex>

      <Form
        form={form}
        layout="vertical"
        initialValues={{ port: 5477, output_format: "auto", quality: "OD", check_interval: 60 }}
        onValuesChange={handleValuesChange}
        onBlur={() => flushAutoSave()}
      >
        {/* 隐藏字段承载平台凭证 JSON，随表单一起保存 */}
        <Form.Item name="platform_credentials" hidden>
          <Input />
        </Form.Item>

        <div className="settings-grid">
          <Card
            title={<CardTitle icon={<VideoCameraOutlined />}>常规录制</CardTitle>}
            extra={<CardHint>检测、输出与保存位置</CardHint>}
            styles={CARD_STYLES}
            loading={isLoading}
          >
            <SettingRow label="检测间隔" desc="每房间轮询间隔" tip="每个房间独立轮询的默认间隔，实际会有 ±15% 随机抖动">
              <NumField name="check_interval" min={10} max={3600} unit="秒" />
            </SettingRow>
            <SettingRow label="下播确认延迟" desc="防瞬时断流误判" tip="检测到下播后等待再次确认，防止瞬时断流误判，0 = 立即结束">
              <NumField name="end_confirm_delay" min={0} max={600} unit="秒" />
            </SettingRow>
            <SettingRow label="重连退避上限" desc="仅约束第 4 次起重试" tip={RECONNECT_TIP}>
              <NumField name="reconnect_backoff_max" min={0} max={3600} unit="秒" />
            </SettingRow>
            <SettingRow
              label="服务端口"
              desc="修改后需重启服务"
              tip="默认 5477；保存后需重启服务，并用新端口访问面板；设置了 RECORDER_PORT 环境变量时以环境变量为准"
            >
              <NumField name="port" min={1} max={65535} />
            </SettingRow>
            <SettingRow label="录制清晰度" desc="不可用时自动降级" tip="所选清晰度不可用时库会自动降级；选“仅音频”只录声音，输出 .m4a/.mp3/.aac">
              <SelectField name="quality" options={Object.entries(QUALITY_LABELS).map(([value, label]) => ({ value, label }))} />
            </SettingRow>
            <SettingRow
              label="录制格式"
              desc="跟随流或固定 MKV"
              tip="自动跟随本次拉流地址后缀（FLV / HLS 转 TS / MP4）；MKV 通用性与容错更好；清晰度选“仅音频”时此项无效（输出由音频格式决定）"
            >
              <Form.Item name="output_format" noStyle>
                <Radio.Group
                  disabled={quality === "audio"}
                  options={[
                    { value: "auto", label: "自动" },
                    { value: "mkv", label: "MKV" },
                  ]}
                  optionType="button"
                />
              </Form.Item>
            </SettingRow>
            <SettingRow
              label="音频格式"
              desc="音频轨处理方式"
              tip="录视频时为音频轨处理（自动=跟随源拷贝，AAC/MP3 需实时转码）；清晰度选“仅音频”时为输出文件封装（自动=M4A，AAC 为裸流，MP3 需实时转码）"
            >
              <SelectField
                name="audio_format"
                options={[
                  { value: "auto", label: "自动" },
                  { value: "aac", label: "AAC" },
                  { value: "m4a", label: "M4A" },
                  { value: "mp3", label: "MP3" },
                ]}
              />
            </SettingRow>
            <SettingRow label="拉流协议" desc="多流地址时优先" tip="平台同时提供多种流地址时优先使用哪种">
              <SelectField
                name="stream_type"
                options={[
                  { value: "auto", label: "自动（库默认）" },
                  { value: "flv", label: "FLV 优先" },
                  { value: "hls", label: "HLS (m3u8) 优先" },
                ]}
              />
            </SettingRow>
            <SettingRow label="保存路径模板" desc="末段为文件名主干" tip={FILE_TEMPLATE_TIP}>
              <TextField name="file_template" placeholder="{platform}/{anchor}/{datetime}_{title}" />
            </SettingRow>
            <SettingRow
              label="录制保存目录"
              desc="留空使用默认目录"
              tip={`留空则使用默认目录；当前生效：${data?.record_dir ?? "data/recordings"}`}
            >
              <TextField name="record_dir" placeholder="默认（data/recordings）" />
            </SettingRow>
          </Card>

          <Card
            title={<CardTitle icon={<GlobalOutlined />}>网络与通知</CardTitle>}
            extra={<CardHint>代理、拉流出口与回调</CardHint>}
            styles={CARD_STYLES}
            loading={isLoading}
          >
            <SettingRow label="强制 HTTPS" desc="流地址改写为 https" tip="把 http 流地址改写为 https，规避 CDN 劫持/拦截">
              <SwitchField name="force_https" />
            </SettingRow>
            <SettingRow
              label="FLV 直连下载"
              desc="直连延迟更低"
              tip="FLV 流改用下载器直连录制（延迟更低，规避 FFmpeg 兼容问题）；不支持额外参数，分段到点直接切文件"
            >
              <SwitchField name="flv_direct_download" />
            </SettingRow>
            <SettingRow label="代理地址" desc="用于检测与解析" tip="用于检测与解析；配合“代理录制平台”也用于拉流，留空不使用">
              <TextField name="proxy_addr" placeholder="留空不使用代理" />
            </SettingRow>
            <SettingRow label="GQL 反代端点" desc="留空直连官方接口" tip={GQL_TIP}>
              <TextField name="gql_endpoint" placeholder="https://gql.twitch.com/gql" />
            </SettingRow>
            <SettingRow label="代理录制平台" desc="所选平台走代理" tip="所选平台的 FFmpeg 拉流走代理地址（国际平台需要），其余平台直连">
              <Form.Item name="proxy_record_platforms" noStyle>
                <Select
                  mode="multiple"
                  allowClear
                  maxTagCount="responsive"
                  placeholder="不使用代理录制"
                  style={{ flex: "1 1 0", minWidth: 0 }}
                  options={platformOptions}
                />
              </Form.Item>
            </SettingRow>
            <SettingRow label="Webhook 通知" desc="会话起止时回调" tip="录制会话开始/结束时 POST JSON，可对接钉钉、企业微信、Bark 等；留空不启用">
              <TextField name="webhook_url" placeholder="https://example.com/webhook" />
            </SettingRow>
          </Card>

          <Card
            title={<CardTitle icon={<ThunderboltOutlined />}>录制限制</CardTitle>}
            extra={<CardHint>并发、磁盘与保留</CardHint>}
            styles={CARD_STYLES}
            loading={isLoading}
          >
            <SettingRow
              label="分段录制"
              desc="开启后按时长切分"
              tip="开启后按右侧秒数把整场直播切分为多个文件，到点自动收尾并开新段"
            >
              <Space size={12}>
                <SwitchField name="segment_enabled" />
                <NumField name="segment_seconds" min={30} max={86400} unit="秒" />
              </Space>
            </SettingRow>
            <SettingRow label="单场最大时长" desc="录满后自动结束" tip="录满此时长后自动结束，0 = 不限制">
              <NumField name="max_session_hours" min={0} max={720} unit="小时" />
            </SettingRow>
            <SettingRow label="磁盘剩余阈值" desc="不足则暂停续录" tip="空间不足则暂停等待释放后自动续录，0 = 不检查">
              <NumField name="min_free_disk_gb" min={0} max={1024} unit="GB" />
            </SettingRow>
            <SettingRow label="连续失败上限" desc="达到后结束本场" tip="达到后结束本次会话，交还轮询稍后自动重试">
              <NumField name="max_consecutive_failures" min={1} max={100} unit="次" />
            </SettingRow>
            <SettingRow label="文件保留天数" desc="超期每小时清理" tip="超期文件（含记录）每小时自动清理，0 = 永久保留">
              <NumField name="retention_days" min={0} max={3650} unit="天" />
            </SettingRow>
            <SettingRow label="全局最大并发" desc="所有平台合计" tip="所有平台合计最多同时录制的路数，0 = 不限制">
              <NumField name="max_concurrent" min={0} max={100} unit="路" />
            </SettingRow>
            <SettingRow label="平台最大并发" desc="同一平台合计" tip="同一平台最多同时录制的路数，0 = 不限制；已满时房间等待空位自动重试">
              <NumField name="max_concurrent_per_platform" min={0} max={100} unit="路" />
            </SettingRow>
          </Card>

          <Card
            title={<CardTitle icon={<ToolOutlined />}>录制后处理</CardTitle>}
            extra={<CardHint>字幕、脚本与编码器</CardHint>}
            styles={CARD_STYLES}
            loading={isLoading}
          >
            <SettingRow label="生成时间字幕" desc="每分段同名 .srt" tip="每个分段生成同名 .srt，每秒一条当时时间，便于对时间轴">
              <SwitchField name="write_time_subtitle" />
            </SettingRow>
            <SettingRow label="录后自定义脚本" desc="后台执行不阻塞" tip="每个分段结束后在后台执行，不阻塞录制">
              <SwitchField name="run_script_after" />
            </SettingRow>
            <SettingRow label="脚本执行命令" desc="支持 {file} 等占位符" tip={SCRIPT_TIP}>
              <TextField name="script_after_cmd" placeholder='例如 python D:\scripts\notify.py "{file}"' />
            </SettingRow>
            <SettingRow label="FFmpeg 路径" desc="留空则在 PATH 查找" tip="指定 ffmpeg 可执行文件的完整路径；留空时在 PATH 中查找">
              <TextField name="ffmpeg_path" placeholder="ffmpeg" />
            </SettingRow>
            <SettingRow label="FFmpeg 额外参数" desc="追加到输出参数" tip="追加到输出参数（如 -bsf:a aac_adtstoasc）；参数非法会导致录制失败">
              <TextField name="ffmpeg_extra_args" placeholder="例如 -bsf:a aac_adtstoasc" />
            </SettingRow>
          </Card>

          <Card
            title={<CardTitle icon={<TeamOutlined />}>平台登录</CardTitle>}
            extra={
              <Button size="small" icon={<PlusOutlined />} onClick={() => updateCreds([...creds, { platform: "", cookie: "" }])}>
                添加平台行
              </Button>
            }
            styles={{ header: CARD_STYLES.header, body: isLoading ? CARD_STYLES.body : { padding: 0 } }}
            loading={isLoading}
          >
            <Table<CredRow>
              size="small"
              rowKey={(_, index) => String(index)}
              dataSource={creds}
              pagination={false}
              columns={credColumns}
            />
            <div className="table-note">
              此处 Cookie 为对应平台的兜底登录凭证（房间未单独配置 Cookie 时生效），每个平台限一行。
            </div>
          </Card>

          <Card
            title={<CardTitle icon={<LockOutlined />}>关于与令牌</CardTitle>}
            extra={<CardHint>对本服务端生效</CardHint>}
            styles={CARD_STYLES}
            loading={isLoading}
          >
            <SettingRow
              label="访问令牌"
              desc="留空不启用鉴权"
              tip="令牌保存在服务端 settings.json；设置后所有接口与 WebSocket 均需携带，登录界面需填写一致令牌"
            >
              <Form.Item name="access_token" noStyle>
                <Input.Password placeholder="留空表示不启用鉴权" autoComplete="new-password" style={{ flex: "1 1 0", minWidth: 0 }} />
              </Form.Item>
            </SettingRow>
            <SettingRow
              label="允许跨域来源"
              desc="每行一条完整来源"
              tip="面板与服务端不在同一地址时需要，留空表示只允许本机。每行一个完整来源（协议+域名+端口）"
            >
              <Form.Item name="allowed_origins" noStyle>
                <Input.TextArea rows={3} placeholder="https://streamget.02000721.xyz" style={{ flex: "1 1 0", minWidth: 0 }} />
              </Form.Item>
            </SettingRow>
            <Typography.Text
              type="secondary"
              style={{ display: "block", fontSize: 12, padding: "8px 0 10px" }}
            >
              StreamGet 录播台 v{summary?.version ?? "…"} · 基于 streamget（流地址解析）+ FFmpeg（录制）
            </Typography.Text>
          </Card>
        </div>
      </Form>
    </Flex>
  );
}
