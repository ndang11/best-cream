import React, { useEffect, useRef } from 'react';
import {
  Text,
  View,
  Image,
  Animated,
  Easing,
  Dimensions,
  SafeAreaView,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { tw } from '../theme/tailwind';
import { COLORS } from '../theme/colors';

const { width } = Dimensions.get('window');
const LOADING_DURATION_MS = 8000;

// eslint-disable-next-line @typescript-eslint/no-require-imports
const SPLASH_HERO_IMAGE = require('../../assets/splash-hero.jpg');

interface SplashScreenProps {
  onFinish?: () => void;
}

export default function SplashScreen({ onFinish }: SplashScreenProps) {
  const imageFadeAnim = useRef(new Animated.Value(0)).current;
  const imageScaleAnim = useRef(new Animated.Value(0.92)).current;
  const imageFloatAnim = useRef(new Animated.Value(0)).current;

  const titleFadeAnim = useRef(new Animated.Value(0)).current;
  const titleSlideAnim = useRef(new Animated.Value(18)).current;

  const progressAnim = useRef(new Animated.Value(0)).current;
  const bottomFadeAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    Animated.parallel([
      Animated.timing(imageFadeAnim, {
        toValue: 1,
        duration: 750,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.spring(imageScaleAnim, {
        toValue: 1,
        friction: 7,
        tension: 42,
        useNativeDriver: true,
      }),
      Animated.timing(titleFadeAnim, {
        toValue: 1,
        duration: 800,
        delay: 200,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.timing(titleSlideAnim, {
        toValue: 0,
        duration: 800,
        delay: 200,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.timing(bottomFadeAnim, {
        toValue: 1,
        duration: 700,
        delay: 350,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
    ]).start();

    const floatLoop = Animated.loop(
      Animated.sequence([
        Animated.timing(imageFloatAnim, {
          toValue: -7,
          duration: 2200,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: true,
        }),
        Animated.timing(imageFloatAnim, {
          toValue: 0,
          duration: 2200,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: true,
        }),
      ])
    );
    floatLoop.start();

    Animated.timing(progressAnim, {
      toValue: 1,
      duration: LOADING_DURATION_MS,
      easing: Easing.bezier(0.25, 0.1, 0.25, 1),
      useNativeDriver: false,
    }).start(({ finished }) => {
      if (finished && onFinish) {
        setTimeout(() => {
          onFinish();
        }, 250);
      }
    });

    return () => {
      floatLoop.stop();
    };
  }, [
    bottomFadeAnim,
    imageFadeAnim,
    imageFloatAnim,
    imageScaleAnim,
    onFinish,
    progressAnim,
    titleFadeAnim,
    titleSlideAnim,
  ]);

  const progressWidth = progressAnim.interpolate({
    inputRange: [0, 1],
    outputRange: ['0%', '100%'],
  });

  const yellowShadowStyle = {
    textShadowColor: 'rgba(17, 17, 17, 0.22)',
    textShadowOffset: { width: 0, height: 2 },
    textShadowRadius: 4,
  };

  const heroSize = Math.min(width * 0.72, 280);

  return (
    <SafeAreaView style={tw`flex-1 bg-pageBg`}>
      <StatusBar style="dark" />

      <View style={tw`flex-1 justify-between items-center px-7 py-8 relative overflow-hidden`}>
        {/* Warm Layered Ambient Background */}
        <View
          style={{
            position: 'absolute',
            width: width * 1.15,
            height: width * 1.15,
            borderRadius: (width * 1.15) / 2,
            backgroundColor: COLORS.butterYellowLight,
            top: -width * 0.35,
            right: -width * 0.25,
            opacity: 0.75,
          }}
        />
        <View
          style={{
            position: 'absolute',
            width: width * 0.95,
            height: width * 0.95,
            borderRadius: (width * 0.95) / 2,
            backgroundColor: COLORS.strawberryPinkLight,
            bottom: -width * 0.28,
            left: -width * 0.28,
            opacity: 0.7,
          }}
        />
        <View
          style={{
            position: 'absolute',
            width: width * 0.85,
            height: width * 0.85,
            borderRadius: (width * 0.85) / 2,
            backgroundColor: COLORS.surfaceBright,
            top: '22%',
            opacity: 0.85,
          }}
        />

        {/* Top Spacer */}
        <View style={tw`h-4`} />

        {/* Center Hero: Brand Typography Above + Frameless Pancake & Ice Cream Image */}
        <View style={tw`items-center w-full`}>
          <Animated.View
            style={[
              tw`items-center px-2 mb-6`,
              {
                opacity: titleFadeAnim,
                transform: [{ translateY: titleSlideAnim }],
              },
            ]}
          >
            <Text style={tw`text-[38px] font-black tracking-tight text-center leading-[44px]`}>
              <Text style={tw`text-chocolateBrown`}>Best </Text>
              <Text style={[tw`text-butterYellow`, yellowShadowStyle]}>
                Cream
              </Text>
            </Text>
            <Text style={tw`text-[36px] font-black tracking-tight text-center leading-[42px] mt-0.5`}>
              <Text style={tw`text-chocolateBrown`}>And </Text>
              <Text style={[tw`text-butterYellow`, yellowShadowStyle]}>
                Pancakes
              </Text>
            </Text>

            <View style={tw`flex-row items-center gap-2 mt-3.5 bg-white/90 px-4 py-1.5 rounded-full border border-borderSubtle shadow-sm`}>
              <View style={tw`w-2 h-2 rounded-full bg-chocolateBrown`} />
              <Text style={tw`text-[11px] font-extrabold uppercase tracking-widest text-chocolateBrown`}>
                Artisanal Gelato & Fluffy Stacks
              </Text>
              <View style={tw`w-2 h-2 rounded-full bg-butterYellow`} />
            </View>
          </Animated.View>

          <Animated.View
            style={[
              tw`items-center justify-center`,
              {
                opacity: imageFadeAnim,
                transform: [{ scale: imageScaleAnim }, { translateY: imageFloatAnim }],
              },
            ]}
          >
            <Image
              source={SPLASH_HERO_IMAGE}
              style={[tw`rounded-3xl`, { width: heroSize, height: heroSize * 1.08 }]}
              resizeMode="cover"
            />
          </Animated.View>
        </View>

        {/* Bottom: Clean Standalone Loader */}
        <Animated.View
          style={[
            tw`w-full max-w-[280px] items-center pb-5`,
            { opacity: bottomFadeAnim },
          ]}
        >
          <View style={tw`w-full h-2 rounded-full bg-white border border-borderSubtle overflow-hidden shadow-sm`}>
            <Animated.View
              style={[tw`h-full bg-butterYellow rounded-full`, { width: progressWidth }]}
            />
          </View>
          <Text style={tw`text-[11px] font-bold tracking-wider uppercase text-chocolateBrownLight mt-2.5`}>
            Preparing your treats...
          </Text>
        </Animated.View>
      </View>
    </SafeAreaView>
  );
}
