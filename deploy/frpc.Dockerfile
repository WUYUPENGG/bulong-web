# frpc 镜像：在官方社区镜像基础上把配置烤进去
#
# 为什么不直接 bind mount frpc.toml：NAS 上 Jenkins 是经 /var/run/docker.sock 驱动宿主 Docker 的，
# Jenkins 工作区里的文件在宿主机上没有对应路径，bind mount 会落空。烤进镜像就没有宿主机路径依赖。
#
# 构建（上下文必须是仓库根目录）：
#   docker build -f deploy/frpc.Dockerfile -t aramhex-frpc:latest .
# 配置里的 {{ .Envs.XXX }} 在容器启动时由 compose 注入环境变量渲染。
#
# 版本跟公网 VPS 上的 frps 对齐（当前是 0.64.0）：frpc 比 frps 新太多时，
# 新客户端用到的协议特性旧服务端不一定认。改版本时两边一起改。

ARG FRPC_BASE=snowdreamtech/frpc:0.64.0-alpine
FROM ${FRPC_BASE}

COPY deploy/frpc.toml /etc/frp/frpc.toml
