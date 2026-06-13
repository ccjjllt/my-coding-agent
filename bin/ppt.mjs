#!/usr/bin/env node
import { Command } from 'commander'
import { resolve } from 'path'
import PptxGenJS from 'pptxgenjs'
import { PRODUCT_VERSION } from '../src/version.mjs'
import { atomicWriteWithTempFile } from '../src/memory/atomicWrite.mjs'

const THEMES = {
  blue: { primary: '1B3A5C', accent: '4A9BD9', bg: 'FFFFFF', text: '1A1A1A', lightBg: 'E8F0FE' },
  dark: { primary: '1A1A2E', accent: '0F3460', bg: '0F0F1A', text: 'FFFFFF', lightBg: '1A1A2E' },
  green: { primary: '1B5E20', accent: '4CAF50', bg: 'FFFFFF', text: '1A1A1A', lightBg: 'E8F5E9' },
  orange: { primary: 'BF360C', accent: 'FF7043', bg: 'FFFFFF', text: '1A1A1A', lightBg: 'FBE9E7' },
  purple: { primary: '4A148C', accent: 'AB47BC', bg: 'FFFFFF', text: '1A1A1A', lightBg: 'F3E5F5' },
}

function generateOutline(topic) {
  return [
    { title: topic, type: 'cover' },
    { title: '目录', type: 'toc', items: ['概述与背景', '核心概念', '详细步骤', '最佳实践', '常见问题', '总结与展望'] },
    { title: '概述与背景', type: 'content', points: [topic + ' 的基本定义', '为什么需要 ' + topic, topic + ' 的应用场景', '行业现状与发展趋势'] },
    { title: '核心概念', type: 'content', points: ['关键术语解释', '基础原理说明', '核心组件介绍', '技术架构概览'] },
    { title: '详细步骤', type: 'steps', steps: [
      { step: '1', title: '准备工作', desc: '环境配置与依赖安装' },
      { step: '2', title: '基础操作', desc: '掌握基本功能和用法' },
      { step: '3', title: '进阶使用', desc: '高级特性和技巧' },
      { step: '4', title: '实战应用', desc: '真实场景案例演示' },
    ]},
    { title: '最佳实践', type: 'content', points: ['遵循官方推荐的使用方式', '性能优化策略', '安全注意事项', '团队协作规范'] },
    { title: '常见问题', type: 'faq', items: [
      { q: '如何快速上手？', a: '从官方文档和示例开始，循序渐进' },
      { q: '遇到错误怎么办？', a: '查看日志、搜索文档、社区求助' },
      { q: '如何提升效率？', a: '善用快捷键、模板和自动化工具' },
    ]},
    { title: '总结与展望', type: 'content', points: ['核心要点回顾', '关键收获总结', '未来发展方向', '学习资源推荐'] },
    { title: '谢谢观看', type: 'end', subtitle: '欢迎提问与交流' },
  ]
}

function addHeader(pptx, slide, title, theme) {
  slide.addShape(pptx.ShapeType.rect, { x: 0, y: 0, w: '100%', h: 0.08, fill: { color: theme.accent } })
  slide.addText(title, { x: 0.8, y: 0.3, w: 8.4, h: 0.8, fontSize: 28, fontFace: 'Microsoft YaHei', color: theme.primary, bold: true })
  slide.addShape(pptx.ShapeType.rect, { x: 0.8, y: 1.15, w: 2.0, h: 0.04, fill: { color: theme.accent } })
}

async function createPPT(topic, options) {
  const theme = THEMES[options.theme] || THEMES.blue
  const outline = generateOutline(topic)
  const pptx = new PptxGenJS()
  pptx.layout = options.layout || 'LAYOUT_16x9'
  pptx.author = 'Chovy Code'
  pptx.title = topic

  // 封面页
  const s0 = pptx.addSlide()
  s0.addShape(pptx.ShapeType.rect, { x: 0, y: 0, w: '100%', h: '100%', fill: { color: theme.primary } })
  s0.addShape(pptx.ShapeType.rect, { x: 0.8, y: 2.8, w: 3.5, h: 0.06, fill: { color: theme.accent } })
  s0.addText(topic, { x: 0.8, y: 1.2, w: 8.4, h: 1.5, fontSize: 36, fontFace: 'Microsoft YaHei', color: 'FFFFFF', bold: true })
  s0.addText('深入解析与实践指南', { x: 0.8, y: 3.1, w: 8.4, h: 0.8, fontSize: 18, fontFace: 'Microsoft YaHei', color: theme.accent })
  s0.addText(new Date().toLocaleDateString('zh-CN'), { x: 0.8, y: 4.2, w: 8.4, h: 0.5, fontSize: 12, fontFace: 'Microsoft YaHei', color: 'AAAAAA' })

  // 目录页
  const s1 = pptx.addSlide()
  addHeader(pptx, s1, '目录', theme)
  outline[1].items.forEach((item, i) => {
    s1.addShape(pptx.ShapeType.ellipse, { x: 1.0, y: 1.5 + i * 0.7, w: 0.4, h: 0.4, fill: { color: theme.accent } })
    s1.addText(String(i + 1), { x: 1.0, y: 1.5 + i * 0.7, w: 0.4, h: 0.4, fontSize: 14, fontFace: 'Microsoft YaHei', color: 'FFFFFF', align: 'center', valign: 'middle' })
    s1.addText(item, { x: 1.7, y: 1.5 + i * 0.7, w: 7, h: 0.4, fontSize: 18, fontFace: 'Microsoft YaHei', color: theme.text })
  })

  // 内容页
  for (let i = 2; i < outline.length - 1; i++) {
    const section = outline[i]
    const slide = pptx.addSlide()
    addHeader(pptx, slide, section.title, theme)

    if (section.type === 'content') {
      section.points.forEach((point, j) => {
        const y = 1.6 + j * 0.85
        slide.addShape(pptx.ShapeType.rect, { x: 0.8, y, w: 0.08, h: 0.55, fill: { color: theme.accent } })
        slide.addShape(pptx.ShapeType.rect, { x: 1.1, y, w: 8.2, h: 0.6, fill: { color: theme.lightBg }, rectRadius: 0.05 })
        slide.addText(point, { x: 1.3, y, w: 7.8, h: 0.6, fontSize: 16, fontFace: 'Microsoft YaHei', color: theme.text, valign: 'middle' })
      })
    }

    if (section.type === 'steps') {
      section.steps.forEach((step, j) => {
        const col = j % 2, row = Math.floor(j / 2)
        const x = 0.8 + col * 4.5, y = 1.6 + row * 2.0
        slide.addShape(pptx.ShapeType.rect, { x, y, w: 4.0, h: 1.6, fill: { color: theme.lightBg }, rectRadius: 0.1, shadow: { type: 'outer', blur: 3, offset: 2, color: 'CCCCCC', opacity: 0.3 } })
        slide.addShape(pptx.ShapeType.ellipse, { x: x + 0.2, y: y + 0.2, w: 0.5, h: 0.5, fill: { color: theme.accent } })
        slide.addText(step.step, { x: x + 0.2, y: y + 0.2, w: 0.5, h: 0.5, fontSize: 18, fontFace: 'Microsoft YaHei', color: 'FFFFFF', bold: true, align: 'center', valign: 'middle' })
        slide.addText(step.title, { x: x + 0.9, y: y + 0.2, w: 2.8, h: 0.5, fontSize: 16, fontFace: 'Microsoft YaHei', color: theme.primary, bold: true })
        slide.addText(step.desc, { x: x + 0.9, y: y + 0.8, w: 2.8, h: 0.5, fontSize: 13, fontFace: 'Microsoft YaHei', color: '666666' })
      })
    }

    if (section.type === 'faq') {
      section.items.forEach((item, j) => {
        const y = 1.6 + j * 1.3
        slide.addShape(pptx.ShapeType.rect, { x: 0.8, y, w: 0.6, h: 0.4, fill: { color: theme.accent }, rectRadius: 0.05 })
        slide.addText('Q', { x: 0.8, y, w: 0.6, h: 0.4, fontSize: 14, fontFace: 'Microsoft YaHei', color: 'FFFFFF', bold: true, align: 'center', valign: 'middle' })
        slide.addText(item.q, { x: 1.6, y, w: 7.6, h: 0.4, fontSize: 15, fontFace: 'Microsoft YaHei', color: theme.primary, bold: true })
        slide.addText(item.a, { x: 1.6, y: y + 0.5, w: 7.6, h: 0.5, fontSize: 13, fontFace: 'Microsoft YaHei', color: '555555' })
      })
    }
  }

  // 结束页
  const sEnd = pptx.addSlide()
  sEnd.addShape(pptx.ShapeType.rect, { x: 0, y: 0, w: '100%', h: '100%', fill: { color: theme.primary } })
  sEnd.addText('谢谢观看', { x: 0, y: 1.5, w: '100%', h: 1.5, fontSize: 42, fontFace: 'Microsoft YaHei', color: 'FFFFFF', bold: true, align: 'center' })
  sEnd.addShape(pptx.ShapeType.rect, { x: 3.5, y: 3.2, w: 3, h: 0.05, fill: { color: theme.accent } })
  sEnd.addText('欢迎提问与交流', { x: 0, y: 3.5, w: '100%', h: 0.8, fontSize: 18, fontFace: 'Microsoft YaHei', color: theme.accent, align: 'center' })

  const safeName = topic.replace(/[^a-zA-Z0-9\u4e00-\u9fff]/g, '_').slice(0, 50)
  const fileName = options.output || (safeName + '.pptx')
  const outputPath = resolve(process.cwd(), fileName)
  await atomicWriteWithTempFile(outputPath, tempPath => pptx.writeFile({ fileName: tempPath }))
  return outputPath
}

const program = new Command()
program.name('chovy-ppt').description('Generate PPT from topic').version(PRODUCT_VERSION)
program
  .argument('<topic>', 'Topic, e.g. "How to use ClaudeCode"')
  .option('-t, --theme <theme>', 'Theme (blue|dark|green|orange|purple)', 'blue')
  .option('-o, --output <file>', 'Output filename')
  .option('-l, --layout <layout>', 'Layout (LAYOUT_16x9|LAYOUT_4x3)', 'LAYOUT_16x9')
  .action(async (topic, options) => {
    try {
      console.log('\n  Generating PPT: "' + topic + '"\n')
      const outputPath = await createPPT(topic, options)
      console.log('  Done: ' + outputPath + '\n')
    } catch (err) {
      if (err.code === 'ERR_MODULE_NOT_FOUND' && err.message.includes('pptxgenjs')) {
        console.error('\n  Missing dependency: npm install pptxgenjs\n')
      } else {
        console.error('\n  Error: ' + err.message + '\n')
      }
      process.exit(1)
    }
  })

program.parse()
