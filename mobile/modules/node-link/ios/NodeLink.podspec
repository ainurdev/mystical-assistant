Pod::Spec.new do |s|
  s.name           = 'NodeLink'
  s.version        = '0.1.0'
  s.summary        = 'Pinned, signed requests from the Mystical app to its paired desktops'
  s.license        = 'MIT'
  s.author         = 'Mystical'
  s.homepage       = 'https://github.com/ainurdev/mystical-assistant'
  s.platforms      = { :ios => '16.4' }
  s.swift_version  = '5.9'
  s.source         = { git: '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'
  s.source_files = '*.swift', 'Core/**/*.swift'
  s.exclude_files = 'Package.swift', 'Tests/**/*'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }

  # SwiftNIO comes as Swift packages only. React Native adds them to the Pods project.
  spm_dependency(s, url: 'https://github.com/apple/swift-nio.git',
    requirement: { kind: 'upToNextMajorVersion', minimumVersion: '2.106.1' },
    products: ['NIOCore', 'NIOPosix', 'NIOHTTP1', 'NIOTLS', 'NIOWebSocket'])
  spm_dependency(s, url: 'https://github.com/apple/swift-nio-ssl.git',
    requirement: { kind: 'upToNextMajorVersion', minimumVersion: '2.39.1' },
    products: ['NIOSSL'])
end
