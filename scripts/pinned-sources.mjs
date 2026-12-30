// 固定的第三方组件与数据版本（与 THIRD_PARTY_NOTICES.md 保持一致）
export const SOURCES = {
  'ocgcore-wasm': {
    version: '0.1.7',
    license: 'MIT',
    url: 'https://github.com/n1xx1/ocgcore-wasm',
    coreCommit: '1e3bcfd95560eea7bddd00ef79a13b247d9a6585',
  },
  'edo9300/ygopro-core': {
    commit: '1e3bcfd95560eea7bddd00ef79a13b247d9a6585',
    license: 'AGPL-3.0 (with ygopro-core additional terms, see vendor/ygopro-core/LICENSE)',
    url: 'https://github.com/edo9300/ygopro-core',
  },
  CardScripts: {
    commit: 'c4ccb5818614cbdb52f33a46b86261cbd696a5f8',
    license: 'AGPL-3.0',
    url: 'https://github.com/ProjectIgnis/CardScripts',
  },
  BabelCDB: {
    commit: '2bf12649eaa84641790ce0b95ac975aecffd7be7',
    license: 'Project Ignis 数据仓库（见仓库说明，未声明标准 SPDX 许可证）',
    url: 'https://github.com/ProjectIgnis/BabelCDB',
    // 构建时合并 cards.cdb 与全部 release-*.cdb（正式发售的卡包）；不含 prerelease-*.cdb / unofficial / rush / skills
  },
  LFLists: {
    commit: '65761e25198a92d72d6e654fb5c0d245d15193a0',
    license: 'Project Ignis 禁限卡表仓库（见仓库说明，未声明标准 SPDX 许可证）',
    url: 'https://github.com/ProjectIgnis/LFLists',
  },
  'mycard/ygopro-database': {
    commit: '37f4a24101fdcc35793bb137744cd46f151683cf',
    license: '见仓库说明（未声明标准 SPDX 许可证；仅使用 zh-CN / en-US 文本资源）',
    url: 'https://github.com/mycard/ygopro-database',
  },
}
