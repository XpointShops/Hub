param([Parameter(Mandatory=$true)][string]$OutputDirectory)
$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
$xpointTlsRoot=[IO.Path]::GetFullPath($OutputDirectory)
if (-not (Test-Path -LiteralPath $xpointTlsRoot -PathType Container)) { throw 'Existing private test directory required' }
$xpointCertPath=Join-Path $xpointTlsRoot 'localhost.crt'
$xpointKeyPath=Join-Path $xpointTlsRoot 'localhost.key'
if ((Test-Path -LiteralPath $xpointCertPath) -or (Test-Path -LiteralPath $xpointKeyPath)) { throw 'Fresh test certificate paths required; no overwrite' }
$xpointRsa=[Security.Cryptography.RSA]::Create(2048)
try {
  $xpointRequest=[Security.Cryptography.X509Certificates.CertificateRequest]::new('CN=localhost',$xpointRsa,[Security.Cryptography.HashAlgorithmName]::SHA256,[Security.Cryptography.RSASignaturePadding]::Pkcs1)
  $xpointRequest.CertificateExtensions.Add([Security.Cryptography.X509Certificates.X509BasicConstraintsExtension]::new($true,$false,0,$true))
  $xpointSan=[Security.Cryptography.X509Certificates.SubjectAlternativeNameBuilder]::new()
  $xpointSan.AddDnsName('localhost')
  $xpointSan.AddIpAddress([Net.IPAddress]::Loopback)
  $xpointRequest.CertificateExtensions.Add($xpointSan.Build())
  $xpointCertificate=$xpointRequest.CreateSelfSigned([DateTimeOffset]::UtcNow.AddMinutes(-5),[DateTimeOffset]::UtcNow.AddDays(1))
  try {
    [IO.File]::WriteAllText($xpointCertPath,$xpointCertificate.ExportCertificatePem(),[Text.UTF8Encoding]::new($false))
    [IO.File]::WriteAllText($xpointKeyPath,$xpointRsa.ExportPkcs8PrivateKeyPem(),[Text.UTF8Encoding]::new($false))
  } finally { $xpointCertificate.Dispose() }
} finally { $xpointRsa.Dispose() }
Write-Output 'Created isolated localhost test certificate; no trust store or server changed.'
