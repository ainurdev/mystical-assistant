Pod::Spec.new do |s|
  s.name           = 'PicturePaste'
  s.version        = '0.1.0'
  s.summary        = 'A picture off the clipboard, on a press, for the Mystical app'
  s.license        = 'MIT'
  s.author         = 'Mystical'
  s.homepage       = 'https://github.com/ainurdev/mystical-assistant'
  s.platforms      = { :ios => '16.4' }
  s.swift_version  = '5.9'
  s.source         = { git: '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'
  s.source_files = '*.swift'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
end
