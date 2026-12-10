// NAS Jenkins 流水线：NAS GitLab 拉源码 → Docker 多阶段构建 → docker compose 滚动更新 → 健康检查。
//
// 作业 aramhex-web 已经建好，配置在 NAS Jenkins 家目录的 jobs/aramhex-web/config.xml：
//   Pipeline script from SCM → Git
//   仓库  http://192.168.31.159:9980/wuyupeng/aramhex-web.git
//   凭据  gitlab-http-creds
//   分支  main，脚本路径 Jenkinsfile
//   触发  SCM 轮询 H/5 * * * *（作业配置里设了，下面 triggers 再声明一次，Jenkins 会合并）
//
// 源码从 NAS GitLab 拉而不是 GitHub：NAS 到 github.com 极慢（桌面端仓库实测 17KB/s），
// 从局域网 GitLab 拉是秒级。GitHub 仍是主仓库，用 scripts/sync_gitlab.sh 推过来。
pipeline {
    // 必须钉在 built-in：NAS 的 Jenkins 还挂了 mac-agent 节点（开发用的 Mac），
    // 用 agent any 会被派到 Mac 上，那就不是「在 NAS 上打包」了。
    agent { label 'built-in' }

    options {
        timestamps()
        timeout(time: 30, unit: 'MINUTES')
        buildDiscarder(logRotator(numToKeepStr: '20'))
        disableConcurrentBuilds()
    }

    triggers { pollSCM('H/5 * * * *') }

    environment {
        // Jenkins 容器里只有 docker CLI，没有 compose / buildx 插件。把宿主机上的
        // docker-compose、docker-buildx 放进 $JENKINS_HOME/.docker/cli-plugins（随家目录持久化），
        // 再用 DOCKER_CONFIG 指过去。插件不在了（容器被重建过）就重新拷一份：
        //   docker cp /usr/libexec/docker/cli-plugins/docker-compose jenkins:/var/jenkins_home/.docker/cli-plugins/
        DOCKER_CONFIG = '/var/jenkins_home/.docker'
        // frp token、BIND_ADDR、镜像源这些都放工作区外：Git 插件每次构建前会 git clean -fdx，
        // 工作区里的 deploy/.env 会被清掉。文件不存在时 compose.sh 只用默认值（只起 web）。
        ENV_FILE = '/var/jenkins_home/aramhex-web.env'
    }

    stages {
        stage('构建镜像') {
            steps {
                sh '''
                    set -eu
                    # 基础镜像与 npm 源由 $ENV_FILE 里的 NODE_IMAGE / FRPC_BASE / NPM_REGISTRY 决定，
                    # 镜像按 BUILD_NUMBER 打 tag
                    IMAGE_TAG=$BUILD_NUMBER deploy/scripts/compose.sh build
                '''
            }
        }

        stage('滚动部署') {
            steps {
                sh '''
                    set -eu
                    # 记下当前在跑的镜像，健康检查失败时回滚
                    docker inspect aramhex-web --format '{{.Config.Image}}' > .prev-image 2>/dev/null || true
                    # 是否带 frpc 隧道由 $ENV_FILE 里的 COMPOSE_PROFILES 决定
                    IMAGE_TAG=$BUILD_NUMBER deploy/scripts/compose.sh up -d --no-build --remove-orphans
                '''
            }
        }

        stage('健康检查') {
            steps {
                sh 'deploy/scripts/healthcheck.sh 60'
            }
        }
    }

    post {
        failure {
            sh '''
                deploy/scripts/compose.sh ps || true
                docker logs --tail 100 aramhex-web || true
                prev=$(cat .prev-image 2>/dev/null || true)
                if [ -n "$prev" ] && [ "$prev" != "aramhex-web:$BUILD_NUMBER" ]; then
                    echo "回滚到 $prev"
                    IMAGE_TAG="${prev#*:}" deploy/scripts/compose.sh up -d --no-build || true
                fi
            '''
        }
        always {
            sh 'docker image prune -f --filter "dangling=true" || true'
            sh 'rm -f .prev-image || true'
        }
    }
}
