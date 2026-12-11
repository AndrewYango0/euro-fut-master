/**
 * 微信云开发（CloudBase）环境配置
 *
 * 使用步骤：
 * 1. 在微信开发者工具顶部点击「云开发」开通环境，复制环境 ID（形如 cloud1-xxxx）
 * 2. 将下方 CLOUD_ENV_ID 填入你的真实环境 ID（留空时自动启用内置精选预览数据包，开箱即可预览全部功能）
 * 3. 在云开发控制台 ->「存储」中，将项目生成的 `cloud-data/football-data` 文件夹上传至根目录
 *    （确保云存储路径形如：`football-data/v1/manifest.json`）
 * 4. 右键 `cloudfunctions/footballGateway` ->「上传并部署：云端安装依赖」即可启用微信无感云端收藏与 PK 同步
 */
module.exports = {
  // 填入你的微信云开发环境 ID，例如：'cloud1-6g0xxxxxx'
  CLOUD_ENV_ID: '',

  // 云存储根前缀（对应 cloud-data/ 下的目录结构）
  CLOUD_STORAGE_PREFIX: 'football-data/v1',

  // 云存储 Bucket FileID 基础前缀（留空时优先通过云函数 footballGateway 自动换取临时下载链接；
  // 若希望前端直连 downloadFile，也可填形如 'cloud://cloud1-xxx.7368-cloud1-xxx-1300000000'）
  CLOUD_BUCKET_BASE: '',

  // 云函数名称
  GATEWAY_FUNCTION_NAME: 'footballGateway',

  // 本地缓存有效期（毫秒）：默认 30 分钟内命中缓存秒开，下拉刷新可强制拉取最新云端分片
  CACHE_TTL_MS: 30 * 60 * 1000,
};
