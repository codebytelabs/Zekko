const path = require('path');
const webpack = require('webpack');

module.exports = {
  entry: {
    popup: './src/popup.tsx',
    background: './src/background.ts',
  },
  output: {
    path: path.resolve(__dirname, 'dist'),
    filename: '[name].js',
    publicPath: '',
    clean: true,
  },
  experiments: {
    asyncWebAssembly: true,
  },
  resolve: {
    extensions: ['.ts', '.tsx', '.js', '.jsx', '.json', '.wasm'],
  },
  module: {
    rules: [
      {
        test: /\.tsx?$/,
        use: 'ts-loader',
        exclude: /node_modules/,
      },
    ],
  },
  plugins: [
    // Browser MV3 extension uses wasm/ (bundler target), never wasm-node/ (fs/path).
    new webpack.IgnorePlugin({
      resourceRegExp: /wasm-node/,
    }),
  ],
  mode: 'production',
  optimization: {
    minimize: false,
  },
  // MV3 service worker / popup: avoid node polyfills
  target: 'web',
  devtool: false,
};
