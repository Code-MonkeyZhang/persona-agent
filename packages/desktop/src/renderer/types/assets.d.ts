/**
 * 渲染层静态资源的模块声明，Vite 构建把图片导入解析为带内容哈希的地址
 * 样式表的通配声明也放在这里。它是全局脚本文件，通配声明在这里才生效，放在带 export 的模块文件里不生效
 */
declare module '*.css' {}

declare module '*.webp' {
  const url: string;
  export default url;
}

declare module '*.png' {
  const url: string;
  export default url;
}
